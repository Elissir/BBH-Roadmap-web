// Línea de tiempo con zoom semántico.
//
// - Rueda del mouse: zoom centrado en el puntero. Arrastrar el fondo: desplazarse.
// - Un elemento con hijos se "abre" cuando ocupa al menos UMBRAL píxeles en pantalla:
//   desde lejos se ven las fases; al acercarse aparecen sus milestones, y luego las tareas.
//   El slider "Detalle" baja ese umbral (los hijos aparecen antes); en el máximo, todo está abierto.
// - El eje cambia de unidad según el zoom (años → trimestres → meses → semanas → días).
// - Arrastrar un elemento lo mueve; arrastrar su borde derecho cambia la duración.
// - Doble clic en un hueco crea un elemento en esa fecha, dentro del bloque donde se hizo el clic.
import { ESTADOS, esHito, finEfectivo, hoy } from './milestone.js';
import { el, sincronizar } from './dom.js';

const DIA = 86400000;
export const aDia = (f) => Math.round(Date.parse(f + 'T00:00:00Z') / DIA);
export const deDia = (n) => new Date(n * DIA).toISOString().slice(0, 10);

const BAR_H = 26;    // alto de una barra
const HDR_H = 24;    // alto de la cabecera de un bloque abierto
const GAP_Y = 6;     // separación vertical entre filas
const PAD = 8;       // relleno inferior de un bloque abierto
const GAP_X = 8;     // aire entre una etiqueta recortada y el elemento siguiente
const SEPARACION = 1.5; // px que se recorta cada lado de una barra: 3 px de aire entre contiguas
const ETIQUETA_MIN = 28; // si queda menos espacio, la etiqueta no se muestra (está en el tooltip)
const UMBRAL = 300;  // ancho mínimo en px para que un elemento muestre su contenido…
const UMBRAL_PANTALLA = 0.45; // …y además al menos esta fracción del ancho visible
// Slider "Detalle" (0–100): multiplica el umbral por 10^(-DETALLE_DECADAS · valor/100), en escala
// logarítmica para que el recorrido sea parejo; en 100 el umbral es 0 y se abre todo.
const DETALLE_DECADAS = 2.5;
const LS_DETALLE = 'roadmap-detalle';
const PX_MIN = 0.12; // píxeles por día (≈ 25 años en pantalla)
const PX_MAX = 160;

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MESES_L = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_SEM = ['do', 'lu', 'ma', 'mi', 'ju', 'vi', 'sá'];

// Unidad del eje según el zoom (px por día).
const ESCALAS = [
  { min: 28, abajo: 'dia', arriba: 'mes', nombre: 'días' },
  { min: 5, abajo: 'semana', arriba: 'mes', nombre: 'semanas' },
  { min: 1.2, abajo: 'mes', arriba: 'anio', nombre: 'meses' },
  { min: 0.4, abajo: 'trimestre', arriba: 'anio', nombre: 'trimestres' },
  { min: 0, abajo: 'anio', arriba: null, nombre: 'años' },
];

function inicioUnidad(dia, unidad) {
  const d = new Date(dia * DIA);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth();
  switch (unidad) {
    case 'dia': return dia;
    case 'semana': return dia - ((d.getUTCDay() + 6) % 7); // lunes
    case 'mes': return Date.UTC(y, m, 1) / DIA;
    case 'trimestre': return Date.UTC(y, m - (m % 3), 1) / DIA;
    default: return Date.UTC(y, 0, 1) / DIA;
  }
}

function siguiente(dia, unidad) {
  const d = new Date(dia * DIA);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth();
  switch (unidad) {
    case 'dia': return dia + 1;
    case 'semana': return dia + 7;
    case 'mes': return Date.UTC(y, m + 1, 1) / DIA;
    case 'trimestre': return Date.UTC(y, m + 3, 1) / DIA;
    default: return Date.UTC(y + 1, 0, 1) / DIA;
  }
}

function etiqueta(dia, unidad, ancho, arriba = false) {
  const d = new Date(dia * DIA);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth(); const n = d.getUTCDate();
  if (arriba) return unidad === 'mes' ? `${MESES_L[m]} ${y}` : String(y);
  switch (unidad) {
    case 'dia': return ancho >= 44 ? `${DIAS_SEM[d.getUTCDay()]} ${n}` : String(n);
    case 'semana': return ancho >= 60 ? `${n} ${MESES[m]}` : String(n);
    case 'mes': return ancho >= 80 ? MESES_L[m] : MESES[m];
    case 'trimestre': return `T${Math.floor(m / 3) + 1}`;
    default: return String(y);
  }
}

function ticks(unidad, d0, d1) {
  const out = [];
  for (let t = inicioUnidad(Math.floor(d0), unidad); t < d1; t = siguiente(t, unidad)) out.push(t);
  return out;
}

const textoDe = (d) => (d.estado === 'hecho' ? '✓ ' : '') + d.titulo;

/** Rango de días [d0, d1) que ocupa un elemento junto con todo lo que contiene. */
function rango(nodo) {
  if (!nodo.rango) {
    const d = nodo.item.data;
    let d0 = aDia(d.inicio); let d1 = aDia(finEfectivo(d)) + 1;
    for (const h of nodo.hijos) { const r = rango(h); d0 = Math.min(d0, r[0]); d1 = Math.max(d1, r[1]); }
    nodo.rango = [d0, d1];
  }
  return nodo.rango;
}

/**
 * Reparte elementos en filas: dos elementos comparten fila si no se pisan en el tiempo.
 * Depende solo de las fechas, así que las filas no cambian al hacer zoom. Luego anota en cada
 * elemento dónde empieza el siguiente de su fila (`limite`), para recortar su etiqueta si no entra.
 */
function empaquetar(medidas) {
  const filas = [];
  const orden = [...medidas].sort((a, b) => rango(a.nodo)[0] - rango(b.nodo)[0] || rango(b.nodo)[1] - rango(a.nodo)[1]);
  for (const m of orden) {
    const [d0, d1] = rango(m.nodo);
    let fila = filas.find((f) => f.fin <= d0);
    if (!fila) filas.push(fila = { fin: -Infinity, h: 0, items: [] });
    fila.items.push(m);
    fila.fin = d1;
    fila.h = Math.max(fila.h, m.h);
  }
  for (const fila of filas) {
    fila.items.forEach((m, i) => { m.limite = fila.items[i + 1]?.inicioPx ?? Infinity; });
  }
  return filas;
}

const altoFilas = (filas) => filas.reduce((s, f) => s + f.h, 0) + GAP_Y * Math.max(0, filas.length - 1);

/**
 * @param cont     contenedor donde dibujar
 * @param cb       { onAbrir(item), onCrear({inicio, padre}), onAgregarHijo(item), onMover(item, nuevaData, { modo: 'mover' | 'inicio' | 'fin', dias }) }
 */
export function crearTimeline(cont, cb) {
  const medidor = document.createElement('canvas').getContext('2d');
  const anchos = new Map();
  const anchoTexto = (t) => {
    if (!anchos.has(t)) {
      medidor.font = '500 12.5px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      anchos.set(t, Math.ceil(medidor.measureText(t).width));
    }
    return anchos.get(t);
  };

  // ---------- DOM
  const boton = (texto, titulo, fn) => el('button', { type: 'button', title: titulo, 'aria-label': titulo, onclick: fn }, texto);
  const lblEscala = el('span', { class: 'zt-escala' });
  const ejeArriba = el('div', { class: 'zt-eje-arriba' });
  const ejeAbajo = el('div', { class: 'zt-eje-abajo' });
  const grilla = el('div', { class: 'zt-grilla' });
  const lienzo = el('div', { class: 'zt-lienzo' });
  const eje = el('div', { class: 'zt-eje' }, ejeArriba, ejeAbajo);
  const viewport = el('div', { class: 'zt-viewport', tabindex: 0, 'aria-label': 'Línea de tiempo' }, grilla, lienzo);
  const detalleGuardado = Number(localStorage.getItem(LS_DETALLE));
  const sliderDetalle = el('input', {
    type: 'range', min: 0, max: 100, step: 1,
    value: Number.isFinite(detalleGuardado) ? Math.min(100, Math.max(0, detalleGuardado)) : 0,
    'aria-label': 'Detalle: cuánto contenido mostrar sin acercarse',
    oninput: () => {
      s.detalle = Number(sliderDetalle.value);
      localStorage.setItem(LS_DETALLE, String(s.detalle));
      s.layout = null;
      programar();
    },
    // Al soltar con el mouse, devolver el foco para que las flechas sigan moviendo la línea de tiempo.
    onpointerup: () => sliderDetalle.blur(),
  });
  cont.replaceChildren(
    el('div', { class: 'zt-controles' },
      boton('−', 'Alejar', () => zoomCentro(1 / 1.6)),
      boton('+', 'Acercar', () => zoomCentro(1.6)),
      boton('Hoy', 'Ir a hoy', irAHoy),
      boton('Ver todo', 'Ajustar el zoom para ver todo', verTodo),
      lblEscala,
      el('label', { class: 'zt-detalle', title: 'Más detalle: los elementos muestran su contenido con menos zoom. Al máximo, todo abierto.' },
        'Detalle', sliderDetalle),
      el('span', { class: 'zt-ayuda' }, 'Rueda: zoom · Arrastrar el fondo: moverse · Doble clic en un hueco: crear')),
    eje,
    viewport,
  );

  // ---------- estado
  const s = {
    raices: [], items: new Map(), nodos: new Map(), editable: false, resaltar: () => true,
    px: 3, inicio: aDia(hoy()) - 120, // vista: píxeles por día y primer día visible (fraccionario)
    layout: null, layoutPx: 0, ajustado: false, bloques: [], raf: 0, drag: null,
    detalle: Number(sliderDetalle.value),
  };
  const ancho = () => viewport.clientWidth;
  /** Ancho en px a partir del cual un elemento con hijos se abre (depende del slider "Detalle"). */
  const umbral = () => (s.detalle >= 100 ? 0
    : Math.max(UMBRAL, ancho() * UMBRAL_PANTALLA) * 10 ** (-DETALLE_DECADAS * s.detalle / 100));
  const programar = () => { if (!s.raf) s.raf = requestAnimationFrame(() => { s.raf = 0; dibujar(); }); };

  // ---------- medición (depende solo del zoom, no de la posición)
  function medir(nodo) {
    const d = nodo.item.data;
    const px = s.px;
    const a = aDia(d.inicio) * px;
    const b = (aDia(finEfectivo(d)) + 1) * px;
    const tw = anchoTexto(textoDe(d));
    // x0/x1: lo que ocupa en pantalla (para no dibujar lo que queda fuera); inicioPx: dónde empieza.
    if (esHito(d)) {
      const c = (a + b) / 2;
      return { nodo, hito: true, c, inicioPx: c - 10, x0: c - 10, x1: c + 14 + tw, h: BAR_H };
    }
    // Se abre cuando ocupa una buena parte de la pantalla: desde lejos solo se ven las fases.
    const abierto = nodo.hijos.length > 0 && b - a >= umbral();
    // El nombre va siempre dentro de la barra (recortado si no entra), así que ocupa solo su rango.
    if (!abierto) return { nodo, a, b, inicioPx: a, x0: a, x1: b, h: BAR_H };
    const filas = empaquetar(nodo.hijos.map(medir));
    const todos = filas.flatMap((f) => f.items);
    return {
      nodo, a, b, abierto: true, filas, inicioPx: Math.min(a, ...todos.map((m) => m.inicioPx)),
      x0: Math.min(a, ...todos.map((m) => m.x0)),
      x1: Math.max(b, ...todos.map((m) => m.x1)),
      h: HDR_H + GAP_Y + altoFilas(filas) + PAD,
    };
  }

  // ---------- dibujo
  function dibujar() {
    const W = ancho();
    if (!W) return;
    if (!s.layout || s.layoutPx !== s.px || s.layoutW !== W) {
      s.layout = empaquetar(s.raices.map(medir));
      s.layoutPx = s.px;
      s.layoutW = W;
    }
    const off = s.inicio * s.px;
    dibujarEje(W);

    s.bloques = [];
    const frag = document.createDocumentFragment();
    let y = PAD;
    for (const fila of s.layout) {
      for (const m of fila.items) dibujarNodo(m, y, 0, frag, off, W);
      y += fila.h + GAP_Y;
    }
    const alto = Math.max(y + PAD, viewport.clientHeight);
    lienzo.style.height = `${alto}px`;
    grilla.style.height = `${alto}px`;
    if (!s.raices.length) {
      frag.append(el('p', { class: 'vacio' }, s.editable
        ? 'Todavía no hay nada. Haz doble clic en la línea de tiempo o usa "+ Nuevo".'
        : 'No hay elementos para mostrar.'));
    }
    sincronizar(lienzo, [...frag.childNodes]); // reutiliza nodos: ver el comentario en dom.js
    if (s.desplazarA) { // asegurar que el elemento recién creado quede a la vista (verticalmente)
      const nuevo = lienzo.querySelector(`[data-clave="${CSS.escape(s.desplazarA)}"]`);
      if (nuevo) {
        const top = parseFloat(nuevo.style.top);
        if (top < viewport.scrollTop || top > viewport.scrollTop + viewport.clientHeight - 60) viewport.scrollTop = top - 80;
      }
      s.desplazarA = null;
    }
  }

  function dibujarEje(W) {
    const esc = ESCALAS.find((e) => s.px >= e.min);
    const x = (dia) => (dia - s.inicio) * s.px;
    const d1 = s.inicio + W / s.px;
    const abajo = []; const arriba = []; const lineas = [];

    for (const t of ticks(esc.abajo, s.inicio, d1)) {
      const w = (siguiente(t, esc.abajo) - t) * s.px;
      const dds = esc.abajo === 'dia' ? new Date(t * DIA).getUTCDay() : -1; // 0 = domingo, 1 = lunes, 6 = sábado
      const tipo = dds === 1 ? ' lunes' : dds === 0 || dds === 6 ? ' finde' : '';
      abajo.push(el('div', { class: `zt-tick${tipo}`, style: `left:${x(t)}px;width:${w}px` }, etiqueta(t, esc.abajo, w)));
      const semana = esc.abajo === 'semana' || dds === 1; // la línea de cada semana es intermedia
      lineas.push(el('div', { class: `zt-linea${semana ? ' semana' : ''}`, style: `left:${x(t)}px` }));
    }
    if (esc.arriba) {
      for (const t of ticks(esc.arriba, s.inicio, d1)) {
        const xi = x(t); const xf = x(siguiente(t, esc.arriba));
        const l = Math.max(xi, 0); // la etiqueta del periodo actual queda pegada a la izquierda
        arriba.push(el('div', { class: 'zt-tick-arriba', style: `left:${l}px;width:${xf - l}px` }, etiqueta(t, esc.arriba, xf - l, true)));
        lineas.push(el('div', { class: 'zt-linea fuerte', style: `left:${xi}px` }));
      }
    }
    const xh = x(aDia(hoy()) + 0.5);
    if (xh >= 0 && xh <= W) {
      lineas.push(el('div', { class: 'zt-hoy', style: `left:${xh}px` }));
      abajo.push(el('div', { class: 'zt-hoy-marca', style: `left:${xh}px` }, 'hoy'));
    }
    sincronizar(ejeAbajo, abajo);
    sincronizar(ejeArriba, arriba);
    sincronizar(grilla, lineas);
    lblEscala.textContent = `Escala: ${esc.nombre}`;
  }

  // limPadre: dónde empieza el elemento que sigue al padre en su fila (las etiquetas de adentro no lo pisan).
  function dibujarNodo(m, y, prof, frag, off, W, limPadre = Infinity) {
    const limite = Math.min(m.limite, limPadre);
    if (m.x1 - off < -40 || m.x0 - off > W + 40) return; // fuera de pantalla
    const { item, color, hijos } = m.nodo;
    const d = item.data;
    const clases = `estado-${d.estado}${s.resaltar(item) ? '' : ' atenuado'}${m.nodo.clave === s.recien ? ' recien' : ''}`;
    const titulo = `${d.titulo}\n${d.inicio}${esHito(d) ? '' : ` → ${d.fin}`} · ${ESTADOS[d.estado].label}${d.responsable ? ` · ${d.responsable}` : ''}${d.descripcion ? `\n${d.descripcion}` : ''}`;
    const comun = { 'data-clave': m.nodo.clave, title: titulo };

    if (m.hito) {
      const espacio = limite - (m.c + 14) - GAP_X;
      frag.append(el('div', { ...comun, class: `zt-hito ${clases}`, style: `left:${m.c - off}px;top:${y}px;--c:${color}` },
        el('span', { class: 'zt-rombo' }),
        espacio >= ETIQUETA_MIN ? el('span', { class: 'zt-texto', style: `max-width:${espacio}px` }, textoDe(d)) : null));
      return;
    }

    // Cada barra se dibuja un poco más angosta que su rango, para que dos elementos contiguos
    // (uno termina el día antes de que empiece el otro) no se fundan en una sola barra.
    const sep = Math.min(SEPARACION, (m.b - m.a) / 4);
    const sx0 = m.a - off + sep; const sx1 = m.b - off - sep;
    const c0 = Math.max(sx0, -4); const c1 = Math.min(sx1, W + 4); // recortar a la pantalla: el texto queda visible
    // En progreso: la barra se rellena desde su inicio hasta la línea de "hoy" (tiempo transcurrido, no avance real).
    const avance = d.estado === 'en-progreso'
      ? Math.max(0, Math.min(c1 - c0, (aDia(hoy()) + 0.5) * s.px - off - c0))
      : 0;
    const barra = (cls, h, conTexto, extra) => el('div', {
      ...comun,
      class: `${cls} ${clases}${sx0 < c0 ? ' cortada-izq' : ''}${sx1 > c1 ? ' cortada-der' : ''}${c1 - c0 < 60 ? ' angosta' : ''}`,
      style: `left:${c0}px;top:${y}px;width:${c1 - c0}px;height:${h}px;--c:${color};--avance:${avance}px`,
    }, el('span', { class: 'zt-texto' }, conTexto ? textoDe(d) : ''), extra,
    // ＋ : crear un elemento adentro de este (aparece al pasar el mouse)
    s.editable && c1 - c0 >= 40 ? el('button', {
      type: 'button', class: 'zt-agregar', title: `Agregar adentro de "${d.titulo}"`, 'aria-label': `Agregar adentro de ${d.titulo}`,
      // el clic se maneja por delegación en el viewport (los nodos se reutilizan entre cuadros)
    }, '＋') : null,
    s.editable && sx0 >= c0 ? el('span', { class: 'zt-asa zt-asa-izq', title: 'Arrastrar para cambiar el inicio' }) : null,
    s.editable && sx1 <= c1 ? el('span', { class: 'zt-asa', title: 'Arrastrar para cambiar el fin' }) : null);

    if (m.abierto) {
      if (c1 > c0) {
        frag.append(el('div', { 'data-bloque': m.nodo.clave, class: `zt-bloque${s.resaltar(item) ? '' : ' atenuado'}`, style: `left:${c0}px;top:${y}px;width:${c1 - c0}px;height:${m.h}px;--c:${color}` }));
        frag.append(barra('zt-cabecera', HDR_H, true));
        s.bloques.push({ clave: m.nodo.clave, prof, x0: c0, x1: c1, y0: y, y1: y + m.h });
      }
      let yy = y + HDR_H + GAP_Y;
      for (const fila of m.filas) {
        for (const hijo of fila.items) dibujarNodo(hijo, yy, prof + 1, frag, off, W, limite);
        yy += fila.h + GAP_Y;
      }
      return;
    }

    const contador = hijos.length
      ? el('span', { class: 'zt-mas', title: `Contiene ${hijos.length} elemento(s): acércate para verlos` }, `+${hijos.length}`)
      : null;
    // El nombre va siempre adentro de la barra, nunca afuera: si no entra, se ven las primeras letras
    // que entran (el nombre completo está en el tooltip).
    if (c1 > c0) frag.append(barra('zt-barra', BAR_H, true, m.b - m.a >= 90 ? contador : null));
  }

  // ---------- navegación
  const limitar = (px) => Math.min(PX_MAX, Math.max(PX_MIN, px));

  function zoomEn(mx, factor) {
    const dia = s.inicio + mx / s.px;
    s.px = limitar(s.px * factor);
    s.inicio = dia - mx / s.px;
    programar();
  }
  function zoomCentro(factor) { zoomEn(ancho() / 2, factor); }

  function irAHoy() {
    s.inicio = aDia(hoy()) - ancho() / 2 / s.px;
    programar();
  }

  function verTodo() {
    const W = ancho();
    if (!W) return;
    s.ajustado = true;
    const todos = [...s.items.values()];
    if (!todos.length) { irAHoy(); return; }
    let min = Infinity; let max = -Infinity;
    for (const i of todos) {
      min = Math.min(min, aDia(i.data.inicio));
      max = Math.max(max, aDia(finEfectivo(i.data)) + 1);
    }
    const margen = W * 0.06;
    s.px = limitar((W - 2 * margen - 120) / Math.max(max - min, 7)); // 120 px extra para etiquetas de hitos
    s.inicio = min - margen / s.px;
    programar();
  }

  const alGirarRueda = (e) => {
    e.preventDefault();
    const mx = e.clientX - viewport.getBoundingClientRect().left;
    const escala = e.deltaMode === 1 ? 16 : 1; // algunas ruedas informan en líneas
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      s.inicio += ((e.deltaX || e.deltaY) * escala) / s.px;
      programar();
    } else {
      zoomEn(mx, Math.exp(-e.deltaY * escala * (e.ctrlKey ? 0.01 : 0.0015))); // ctrlKey = pellizco en trackpad
    }
  };
  viewport.addEventListener('wheel', alGirarRueda, { passive: false });
  eje.addEventListener('wheel', alGirarRueda, { passive: false });

  // Teclado: funciona aunque el foco esté en otro lado (un filtro, un botón), salvo mientras se escribe
  // en un campo o hay un diálogo abierto. Así no hace falta hacer clic en la línea de tiempo primero.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !viewport.isConnected || !viewport.offsetParent) return;
    if (e.target.closest?.('input, select, textarea, [contenteditable], dialog[open]') || document.querySelector('dialog[open]')) return;
    if (e.key === '+' || e.key === '=') zoomCentro(1.4);
    else if (e.key === '-') zoomCentro(1 / 1.4);
    else if (e.key === 'ArrowLeft') { s.inicio -= 80 / s.px; programar(); }
    else if (e.key === 'ArrowRight') { s.inicio += 80 / s.px; programar(); }
    else return;
    e.preventDefault();
  });

  // Botón ＋ (por delegación: los nodos se reutilizan entre cuadros y no llevan manejadores propios).
  viewport.addEventListener('click', (e) => {
    const boton = e.target.closest('.zt-agregar');
    if (!boton) return;
    e.stopPropagation();
    const item = s.items.get(boton.closest('[data-clave]')?.dataset.clave);
    if (item) cb.onAgregarHijo(item);
  });

  // Que Chrome no arranque un arrastre nativo (de texto seleccionado, etc.) que se "robe" el gesto.
  viewport.addEventListener('dragstart', (e) => e.preventDefault());
  eje.addEventListener('dragstart', (e) => e.preventDefault());

  /** Prepara la página para un arrastre propio: sin selecciones de texto y con el foco en la línea de tiempo. */
  function tomarGesto(e) {
    if (e.pointerType === 'mouse') e.preventDefault(); // evita selección de texto y arrastre nativo
    getSelection()?.removeAllRanges();
    if (document.activeElement !== viewport) viewport.focus({ preventScroll: true });
  }

  // La regla de fechas también sirve para desplazarse.
  eje.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    tomarGesto(e);
    s.drag = { x: e.clientX, y: e.clientY, inicio: s.inicio, scroll: viewport.scrollTop, movido: false, dias: 0, pointerId: e.pointerId, modo: 'pan', grupo: [] };
    try { viewport.setPointerCapture(e.pointerId); } catch { /* sin captura: igual funciona dentro de la línea */ }
  });

  // Arrastrar: fondo = desplazarse; elemento = moverlo; borde derecho = cambiar duración; sin mover = abrir.
  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.zt-agregar')) { s.drag = null; return; } // el botón ＋ tiene su propio clic
    tomarGesto(e);
    const objetivo = e.target.closest('[data-clave]');
    s.drag = {
      x: e.clientX, y: e.clientY, inicio: s.inicio, scroll: viewport.scrollTop, movido: false, dias: 0, pointerId: e.pointerId,
      clave: objetivo?.dataset.clave, elem: objetivo,
      modo: !objetivo ? 'pan' : e.target.classList.contains('zt-asa-izq') ? 'inicio' : e.target.classList.contains('zt-asa') ? 'fin' : 'mover',
      ancho0: objetivo?.offsetWidth ?? 0,
      // Al mover, se desplaza también todo lo que contiene (y su bloque de fondo, si está abierto).
      grupo: [],
    };
    if (s.drag.modo === 'mover') {
      const claves = new Set();
      const juntar = (n) => { claves.add(n.clave); n.hijos.forEach(juntar); };
      juntar(s.nodos.get(objetivo.dataset.clave));
      s.drag.grupo = [...viewport.querySelectorAll('[data-clave], [data-bloque]')]
        .filter((e2) => claves.has(e2.dataset.clave ?? e2.dataset.bloque));
      s.drag.cantidad = claves.size - 1;
    }
  });

  viewport.addEventListener('pointermove', (e) => {
    const d = s.drag;
    if (!d) return;
    const dx = e.clientX - d.x; const dy = e.clientY - d.y;
    if (!d.movido) {
      if (Math.hypot(dx, dy) < 4) return;
      d.movido = true;
      try { viewport.setPointerCapture(d.pointerId); } catch { /* puntero ya liberado: seguimos sin captura */ }
      viewport.classList.add(d.modo === 'pan' ? 'desplazando' : 'arrastrando');
    }
    if (d.modo === 'pan' || !s.editable) {
      if (d.modo !== 'pan') return;
      s.inicio = d.inicio - dx / s.px;
      viewport.scrollTop = d.scroll - dy;
      programar();
      return;
    }
    const item = s.items.get(d.clave);
    d.dias = Math.round(dx / s.px);
    const duracion = aDia(finEfectivo(item.data)) - aDia(item.data.inicio) + 1;
    if (d.modo === 'mover') {
      for (const e2 of d.grupo) e2.style.transform = `translateX(${d.dias * s.px}px)`;
    } else if (d.modo === 'fin') {
      d.dias = Math.max(d.dias, 2 - duracion); // mínimo 2 días (1 día sería un hito)
      d.elem.style.width = `${Math.max(4, d.ancho0 + d.dias * s.px)}px`;
    } else { // 'inicio': el borde izquierdo se mueve, el derecho queda fijo
      d.dias = Math.min(d.dias, duracion - 2);
      d.elem.style.transform = `translateX(${d.dias * s.px}px)`;
      d.elem.style.width = `${Math.max(4, d.ancho0 - d.dias * s.px)}px`;
    }
    d.elem.classList.add('arrastrado');
    d.elem.dataset.indicador = d.modo === 'mover'
      ? `${d.dias > 0 ? '+' : ''}${d.dias} d · ${deDia(aDia(item.data.inicio) + d.dias)}${d.cantidad ? ` · con ${d.cantidad} adentro` : ''}`
      : d.modo === 'fin'
        ? `fin: ${deDia(aDia(finEfectivo(item.data)) + d.dias)}`
        : `inicio: ${deDia(aDia(item.data.inicio) + d.dias)}`;
  });

  function soltar(e) {
    const d = s.drag;
    s.drag = null;
    viewport.classList.remove('desplazando', 'arrastrando');
    if (!d || d.modo === 'pan') return;
    const item = s.items.get(d.clave);
    if (!d.movido) { if (e.type === 'pointerup') cb.onAbrir(item); return; }
    if (!s.editable || !d.dias || e.type !== 'pointerup') { programar(); return; } // nada que guardar: restaurar
    const data = { ...item.data };
    if (d.modo === 'mover') {
      data.inicio = deDia(aDia(data.inicio) + d.dias);
      if (data.fin) data.fin = deDia(aDia(data.fin) + d.dias);
    } else if (d.modo === 'fin') {
      data.fin = deDia(aDia(finEfectivo(data)) + d.dias);
    } else {
      data.fin = finEfectivo(data);
      data.inicio = deDia(aDia(data.inicio) + d.dias);
    }
    cb.onMover(item, data, { modo: d.modo, dias: d.dias });
  }
  viewport.addEventListener('pointerup', soltar);
  viewport.addEventListener('pointercancel', soltar);

  viewport.addEventListener('dblclick', (e) => {
    if (!s.editable || e.target.closest('[data-clave]')) return;
    const r = viewport.getBoundingClientRect();
    const mx = e.clientX - r.left; const my = e.clientY - r.top + viewport.scrollTop;
    const bloque = s.bloques
      .filter((b) => mx >= b.x0 && mx <= b.x1 && my >= b.y0 && my <= b.y1)
      .sort((a, b) => b.prof - a.prof)[0];
    cb.onCrear({ inicio: deDia(Math.floor(s.inicio + mx / s.px)), padre: bloque?.clave });
  });

  new ResizeObserver(programar).observe(viewport);

  return {
    /** raices: árbol de nodos { clave, item, hijos, color } */
    actualizar({ raices, items, editable, resaltar }) {
      s.raices = raices;
      s.items = items;
      s.nodos = new Map();
      const indexar = (n) => { s.nodos.set(n.clave, n); n.hijos.forEach(indexar); };
      raices.forEach(indexar);
      s.editable = editable;
      s.resaltar = resaltar;
      s.layout = null;
      viewport.classList.toggle('editable', editable);
      if (!s.ajustado && items.size) verTodo();
      else programar();
    },
    refrescar() {
      if (!s.ajustado && s.items.size) verTodo();
      else programar();
    },
    /**
     * Lleva la vista a `clavePadre` (haciendo zoom hasta que se abra, si hace falta)
     * y resalta un momento a `claveNuevo`.
     */
    enfocar(clavePadre, claveNuevo) {
      const padre = s.nodos.get(clavePadre);
      const W = ancho();
      if (padre && W) {
        const d = padre.item.data;
        const anchoPropio = (aDia(finEfectivo(d)) + 1 - aDia(d.inicio)) * s.px;
        const [d0, d1] = rango(padre);
        const visible = (d0 - s.inicio) * s.px >= 0 && (d1 - s.inicio) * s.px <= W;
        if (anchoPropio < umbral() || !visible) {
          s.px = limitar((W * 0.8) / Math.max(d1 - d0, 1));
          s.inicio = d0 - (W * 0.1) / s.px;
        }
      }
      s.recien = claveNuevo;
      s.desplazarA = claveNuevo;
      clearTimeout(s.tRecien);
      s.tRecien = setTimeout(() => { s.recien = null; programar(); }, 2600);
      programar();
    },
  };
}
