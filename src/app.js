import configBase from '../config.js';
import { el } from './dom.js';
import {
  ESTADOS, claveDe, diasEntre, esHito, finEfectivo, hoy, normalizar, sumarDias, validarConjunto, validarMilestone,
} from './milestone.js';
import { crearStoreDemo } from './store-demo.js';
import { ErrorConflicto, crearStoreGitHub } from './store-github.js';
import { crearTimeline } from './timeline.js';

const LS_CONFIG = 'roadmap-config';
const LS_TOKEN = 'bff-token'; // compartido con el portal (bff.elissirgames.com) y las demás herramientas
const LS_TOKEN_VIEJO = 'roadmap-token';
if (!localStorage.getItem(LS_TOKEN) && localStorage.getItem(LS_TOKEN_VIEJO)) localStorage.setItem(LS_TOKEN, localStorage.getItem(LS_TOKEN_VIEJO));
localStorage.removeItem(LS_TOKEN_VIEJO);
const $ = (sel) => document.querySelector(sel);

// Color por nivel de la jerarquía: cada nivel corre el tono un poco respecto de su padre, así lo de
// adentro se lee como "pariente" del de afuera pero se nota que es otro nivel. OKLCH mantiene el
// brillo parejo entre tonos (el texto blanco se lee igual en todos).
const TONO_BASE = 255;  // azul
const TONO_PASO = 28;   // grados por nivel: azul → índigo → violeta → magenta → rosa…
const colorDeNivel = (prof) => `oklch(0.58 0.17 ${(TONO_BASE + prof * TONO_PASO) % 360})`;

// ---------------------------------------------------------------- configuración

const sinVacios = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== '' && v != null));

function detectarGitHubPages() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (!m) return {};
  const primerSegmento = location.pathname.split('/').filter(Boolean)[0];
  const repo = primerSegmento && !primerSegmento.includes('.') ? primerSegmento : `${m[1]}.github.io`;
  return { owner: m[1], repo };
}

function leerConfig() {
  let guardada = {};
  try { guardada = JSON.parse(localStorage.getItem(LS_CONFIG)) || {}; } catch { /* ignorar */ }
  return {
    branch: 'main', path: 'data/milestones', titulo: 'Roadmap',
    ...detectarGitHubPages(), ...sinVacios(configBase), ...sinVacios(guardada),
  };
}

function crearStore(cfg) {
  if (cfg.modo === 'demo' || !cfg.owner || !cfg.repo) return crearStoreDemo();
  return crearStoreGitHub({ ...cfg, token: localStorage.getItem(LS_TOKEN) || '' });
}

// ---------------------------------------------------------------- estado

const st = {
  config: leerConfig(),
  store: null,
  items: [],
  arbol: { raices: [], nodos: new Map(), advertencias: new Map() },
  filtroEstados: new Set(Object.keys(ESTADOS)),
  filtroResponsable: '',
  vista: 'timeline',
  ultimaCarga: 0,
};

const validos = () => st.items.filter((i) => !i.errores.length);
const resaltar = (item) =>
  st.filtroEstados.has(item.data.estado) && (!st.filtroResponsable || item.data.responsable === st.filtroResponsable);

/** Arma el árbol a partir del campo "padre". Un padre inexistente o un ciclo deja el elemento en el primer nivel. */
function construirArbol(items) {
  const advertencias = validarConjunto(items);
  const nodos = new Map(items.map((item) => [claveDe(item.id), { clave: claveDe(item.id), item, hijos: [], color: null, prof: 0 }]));
  const raices = [];
  for (const nodo of nodos.values()) {
    const p = nodo.item.data.padre;
    if (p && nodos.has(p) && !advertencias.has(nodo.item.id)) nodos.get(p).hijos.push(nodo);
    else raices.push(nodo);
  }
  const porFecha = (a, b) => a.item.data.inicio.localeCompare(b.item.data.inicio) || a.clave.localeCompare(b.clave);
  const pintar = (nodo, prof) => {
    nodo.color = colorDeNivel(prof);
    nodo.prof = prof;
    nodo.hijos.sort(porFecha).forEach((h) => pintar(h, prof + 1));
  };
  raices.sort(porFecha).forEach((r) => pintar(r, 0));
  return { raices, nodos, advertencias };
}

/** Recorre el árbol en orden (padre, luego hijos). */
function* enOrden(nodos) {
  for (const n of nodos) { yield n; yield* enOrden(n.hijos); }
}

// ---------------------------------------------------------------- avisos

function toast(mensaje, tipo = 'info', ms = 3500) {
  const t = el('div', { class: `toast ${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, mensaje);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

function mostrarAviso(...contenido) {
  $('#aviso').replaceChildren(...contenido);
  $('#aviso').hidden = !contenido.length;
}

function manejarError(e) {
  console.error(e);
  if (e instanceof ErrorConflicto) {
    toast(`${e.message} Recargando los datos…`, 'error', 6000);
    cargar();
  } else {
    toast(e.message || String(e), 'error', 6000);
    renderTodo(); // deshace cualquier arrastre visual que no se guardó
  }
}

function avisarProblemas() {
  const rotos = st.items.filter((i) => i.errores.length);
  const advertidos = [...st.arbol.advertencias];
  if (!rotos.length && !advertidos.length) return mostrarAviso();
  mostrarAviso(
    el('strong', {}, 'Hay archivos con problemas:'),
    el('ul', {},
      rotos.map((i) => el('li', {}, el('code', {}, i.id), ` — no se muestra: ${i.errores.join('; ')}`)),
      advertidos.map(([id, errs]) => el('li', {}, el('code', {}, id), ` — se muestra en el primer nivel: ${errs.join('; ')}`))),
  );
}

// ---------------------------------------------------------------- carga y guardado

async function cargar() {
  document.body.classList.add('cargando');
  try {
    st.items = await st.store.listar();
    st.ultimaCarga = Date.now();
    renderTodo();
  } catch (e) {
    mostrarAviso(el('strong', {}, 'No se pudieron cargar los datos. '), e.message || String(e));
    console.error(e);
  } finally {
    document.body.classList.remove('cargando');
  }
}

async function guardar(item, data) {
  const limpio = normalizar(data);
  const errores = validarMilestone(limpio);
  if (errores.length) throw new Error(errores.join('. '));
  const enGitHub = st.store.modo === 'github';
  toast(enGitHub ? 'Guardando (creando commit)…' : 'Guardando…', 'info', 1500);
  const nuevo = item
    ? await st.store.actualizar(item, limpio)
    : await st.store.crear(limpio, new Set(st.items.map((i) => i.id)));
  st.items = item ? st.items.map((i) => (i.id === item.id ? nuevo : i)) : [...st.items, nuevo];
  renderTodo();
  toast(enGitHub ? `Guardado: commit en ${st.config.branch}` : 'Guardado', 'ok');
  return nuevo;
}

async function borrar(item) {
  await st.store.borrar(item);
  st.items = st.items.filter((i) => i.id !== item.id);
  renderTodo();
  toast('Elemento eliminado', 'ok');
}

// ---------------------------------------------------------------- render general

/** Guarda varios elementos juntos: en GitHub es un único commit. */
async function guardarVarios(cambios, mensaje) {
  const limpios = cambios.map(({ item, data }) => ({ item, data: normalizar(data) }));
  for (const { data } of limpios) {
    const errores = validarMilestone(data);
    if (errores.length) throw new Error(`${data.titulo}: ${errores.join('. ')}`);
  }
  const enGitHub = st.store.modo === 'github';
  toast(enGitHub ? `Guardando ${limpios.length} elementos en un commit…` : 'Guardando…', 'info', 1500);
  const nuevos = new Map((await st.store.actualizarVarios(limpios, mensaje)).map((n) => [n.id, n]));
  st.items = st.items.map((i) => nuevos.get(i.id) ?? i);
  renderTodo();
  toast(enGitHub ? `Guardado: 1 commit en ${st.config.branch}` : 'Guardado', 'ok');
}

/**
 * Valores sugeridos para un elemento nuevo dentro de `padre` (ver los dos casos abajo).
 */
function datosDeHijo(padre) {
  const d = padre.data;
  const clave = claveDe(padre.id);

  // Si ya tiene hijos: el nuevo va justo después del que termina último, con su misma duración.
  const ultimo = validos()
    .filter((i) => i.data.padre === clave)
    .reduce((a, b) => (!a || finEfectivo(b.data) > finEfectivo(a.data) ? b : a), null);
  if (ultimo) {
    const inicio = sumarDias(finEfectivo(ultimo.data), 1);
    const fin = esHito(ultimo.data) ? undefined : sumarDias(inicio, diasEntre(ultimo.data.inicio, ultimo.data.fin));
    return { padre: clave, inicio, fin, responsable: d.responsable };
  }

  // Sin hijos: empieza hoy (o al inicio del padre) y dura una semana, sin pasarse del fin del padre.
  const h = hoy();
  const inicio = h >= d.inicio && h <= finEfectivo(d) ? h : d.inicio;
  const semana = sumarDias(inicio, 6);
  const fin = d.fin && semana > d.fin ? d.fin : semana;
  return { padre: claveDe(padre.id), inicio, fin: fin > inicio ? fin : undefined, responsable: d.responsable };
}

/** Mover un elemento arrastra todo lo que contiene (hijos, nietos…) los mismos días. */
function moverConContenido(item, data, { modo, dias }) {
  const nodo = st.arbol.nodos.get(claveDe(item.id));
  const contenido = modo === 'mover' && nodo ? [...enOrden(nodo.hijos)] : [];
  if (!contenido.length) return guardar(item, data);
  const desplazar = (d) => ({ ...d, inicio: sumarDias(d.inicio, dias), ...(d.fin && { fin: sumarDias(d.fin, dias) }) });
  const plural = (n, palabra) => `${n} ${palabra}${n === 1 ? '' : 's'}`;
  return guardarVarios(
    [{ item, data }, ...contenido.map((n) => ({ item: n.item, data: desplazar(n.item.data) }))],
    `Roadmap: mueve "${item.data.titulo}" ${dias > 0 ? '+' : '−'}${plural(Math.abs(dias), 'día')} (con ${plural(contenido.length, 'elemento')} adentro)`,
  );
}

/**
 * Botón ＋ de la línea de tiempo: crea el hijo al instante con un nombre provisorio
 * (primero se ajustan las fechas arrastrando; el nombre se cambia después con un clic).
 */
async function crearHijoRapido(padre) {
  const nuevo = await guardar(null, { titulo: 'Nuevo elemento', estado: 'pendiente', ...datosDeHijo(padre) });
  timeline.enfocar(claveDe(padre.id), claveDe(nuevo.id));
}

const timeline = crearTimeline($('#vista-timeline'), {
  onAbrir: (item) => abrirMilestone(item),
  onCrear: (prefill) => abrirMilestone(null, prefill),
  onAgregarHijo: (item) => crearHijoRapido(item).catch(manejarError),
  onMover: (item, data, movimiento) => moverConContenido(item, data, movimiento).catch(manejarError),
});

function renderTodo() {
  st.arbol = construirArbol(validos());
  avisarProblemas();
  renderFiltros();
  timeline.actualizar({
    raices: st.arbol.raices,
    items: new Map([...st.arbol.nodos].map(([k, n]) => [k, n.item])),
    editable: st.store.puedeEscribir,
    resaltar,
  });
  if (st.vista === 'lista') renderLista();
}

function renderConexion() {
  const s = st.store;
  $('#btn-conexion').textContent = s.modo === 'demo'
    ? 'Modo demo'
    : `${s.descripcion} · ${s.puedeEscribir ? 'conectando…' : 'solo lectura'}`;
  $('#btn-conexion').classList.toggle('demo', s.modo === 'demo');
  $('#lnk-historial').hidden = !s.enlace;
  if (s.enlace) $('#lnk-historial').href = s.enlace;
  $('#btn-nuevo').textContent = s.puedeEscribir ? '+ Nuevo' : 'Conectar para editar';
  document.body.classList.toggle('solo-lectura', !s.puedeEscribir);

  if (s.modo === 'github' && s.puedeEscribir) {
    s.usuario().then(
      (login) => { $('#btn-conexion').textContent = `${s.descripcion} · @${login}`; },
      (e) => {
        $('#btn-conexion').textContent = `${s.descripcion} · token inválido`;
        mostrarAviso(el('strong', {}, 'El token no funciona: '), e.message, '. Revísalo en "Conexión".');
      },
    );
  }
}

function renderFiltros() {
  $('#filtro-estados').replaceChildren(...Object.entries(ESTADOS).map(([clave, { label }]) => {
    const n = validos().filter((i) => i.data.estado === clave).length;
    return el('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(st.filtroEstados.has(clave)),
      onclick: () => {
        if (st.filtroEstados.has(clave)) st.filtroEstados.delete(clave); else st.filtroEstados.add(clave);
        renderTodo();
      },
    }, el('span', { class: `muestra estado-${clave}` }), `${label} (${n})`);
  }));

  const responsables = [...new Set(validos().map((i) => i.data.responsable).filter(Boolean))].sort();
  if (st.filtroResponsable && !responsables.includes(st.filtroResponsable)) st.filtroResponsable = '';
  $('#filtro-responsable').replaceChildren(
    el('option', { value: '' }, 'Todos'),
    ...responsables.map((r) => el('option', { value: r, selected: r === st.filtroResponsable }, r)),
  );
  $('#lista-responsables').replaceChildren(...responsables.map((r) => el('option', { value: r })));
}

function cambiarVista(vista) {
  st.vista = vista;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vista === vista)));
  $('#vista-timeline').hidden = vista !== 'timeline';
  $('#vista-lista').hidden = vista !== 'lista';
  if (vista === 'timeline') timeline.refrescar();
  if (vista === 'lista') renderLista();
}

// ---------------------------------------------------------------- lista (árbol)

function formatoFecha(f) {
  return new Date(f + 'T00:00:00').toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
}

function renderLista() {
  const nodos = [...enOrden(st.arbol.raices)];
  if (!nodos.length) {
    $('#vista-lista').replaceChildren(el('p', { class: 'vacio' }, 'No hay elementos para mostrar.'));
    return;
  }
  const h = hoy();
  $('#vista-lista').replaceChildren(el('table', { class: 'lista' },
    el('thead', {}, el('tr', {}, ['Elemento', 'Estado', 'Inicio', 'Fin', 'Duración', 'Responsable'].map((t) => el('th', {}, t)))),
    el('tbody', {}, nodos.map(({ item, color, prof, hijos }) => {
      const d = item.data;
      const dias = diasEntre(d.inicio, finEfectivo(d)) + 1;
      const atrasado = d.estado !== 'hecho' && finEfectivo(d) < h;
      return el('tr', {
        tabindex: 0, class: resaltar(item) ? null : 'atenuado',
        onclick: () => abrirMilestone(item), onkeydown: (e) => e.key === 'Enter' && abrirMilestone(item),
      },
      el('td', { style: `padding-left:${14 + prof * 22}px` },
        el('span', { class: 'marca-color', style: `--c:${color}` }),
        el(prof === 0 ? 'strong' : 'span', {}, d.titulo),
        hijos.length ? el('span', { class: 'cuenta' }, ` (${hijos.length})`) : null,
        d.descripcion ? el('div', { class: 'desc' }, d.descripcion) : null),
      el('td', {}, el('span', { class: 'badge', style: `--c:${ESTADOS[d.estado].color}` }, ESTADOS[d.estado].label)),
      el('td', {}, formatoFecha(d.inicio)),
      el('td', { class: atrasado ? 'atrasado' : null, title: atrasado ? 'Vencido y sin terminar' : null },
        esHito(d) ? '—' : formatoFecha(d.fin)),
      el('td', {}, esHito(d) ? 'Hito' : `${dias} días`),
      el('td', {}, d.responsable || '—'));
    }))));
}

// ---------------------------------------------------------------- diálogo de elemento

let editando = null;

/** Opciones de "Dentro de": todo el árbol, menos el propio elemento, sus descendientes y los hitos. */
function opcionesPadre(item) {
  const excluidos = new Set();
  if (item) {
    const propio = st.arbol.nodos.get(claveDe(item.id));
    for (const n of enOrden([propio])) excluidos.add(n.clave);
  }
  const opciones = [el('option', { value: '' }, '— Nada (primer nivel) —')];
  for (const n of enOrden(st.arbol.raices)) {
    if (excluidos.has(n.clave) || esHito(n.item.data)) continue;
    opciones.push(el('option', { value: n.clave }, `${' '.repeat(n.prof)}${n.item.data.titulo}`));
  }
  return opciones;
}

function abrirMilestone(item, prefill = {}) {
  const dlg = $('#dlg-milestone');
  if (dlg.open) return;
  if (!item && !st.store.puedeEscribir) return abrirConexion();
  editando = item;
  const form = $('#form-milestone');
  const d = item ? item.data : { estado: 'pendiente', inicio: hoy(), ...prefill };
  form.estado.replaceChildren(...Object.entries(ESTADOS).map(([k, v]) => el('option', { value: k }, v.label)));
  form.padre.replaceChildren(...opcionesPadre(item));
  for (const campo of ['titulo', 'inicio', 'fin', 'estado', 'padre', 'responsable', 'descripcion']) {
    form[campo].value = d[campo] ?? '';
  }

  const soloLectura = !st.store.puedeEscribir;
  form.querySelectorAll('input, select, textarea').forEach((c) => { c.disabled = soloLectura; });
  $('#dlg-titulo').textContent = item ? (soloLectura ? d.titulo : 'Editar elemento') : 'Nuevo elemento';
  $('#btn-eliminar').hidden = !item || soloLectura;
  $('#btn-agregar-hijo').hidden = !item || soloLectura || esHito(item.data);
  $('#btn-guardar').hidden = soloLectura;
  $('#btn-cancelar').textContent = soloLectura ? 'Cerrar' : 'Cancelar';
  $('#form-errores').replaceChildren();

  const meta = $('#form-meta');
  meta.replaceChildren();
  if (item && st.store.enlace) {
    meta.append('Archivo ', el('code', {}, `${st.config.path}/${item.id}`), ' · ',
      el('a', { href: `${st.store.enlace}/${encodeURIComponent(item.id)}`, target: '_blank', rel: 'noopener' }, 'ver historial de cambios'));
  }

  dlg.showModal();
  if (!soloLectura) form.titulo.focus();
}

function leerFormulario() {
  const f = $('#form-milestone');
  return {
    titulo: f.titulo.value, inicio: f.inicio.value, fin: f.fin.value || undefined, estado: f.estado.value,
    padre: f.padre.value || undefined, responsable: f.responsable.value, descripcion: f.descripcion.value,
  };
}

function bloquearDialogo(dialogo, bloquear) {
  dialogo.querySelectorAll('button').forEach((b) => { b.disabled = bloquear; });
}

$('#form-milestone').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = leerFormulario();
  const errores = validarMilestone(normalizar(data));
  const hijos = editando ? st.arbol.nodos.get(claveDe(editando.id))?.hijos ?? [] : [];
  if (!data.fin && hijos.length) errores.push('Tiene elementos adentro: necesita una fecha de fin (un hito no puede contener nada)');
  if (errores.length) {
    $('#form-errores').replaceChildren(...errores.map((m) => el('li', {}, m)));
    return;
  }
  const dlg = $('#dlg-milestone');
  bloquearDialogo(dlg, true);
  try {
    await guardar(editando, data);
    dlg.close();
  } catch (err) {
    if (err instanceof ErrorConflicto) dlg.close();
    else $('#form-errores').replaceChildren(el('li', {}, err.message));
    manejarError(err);
  } finally {
    bloquearDialogo(dlg, false);
  }
});

$('#btn-eliminar').addEventListener('click', async () => {
  if (!editando) return;
  const hijos = st.arbol.nodos.get(claveDe(editando.id))?.hijos ?? [];
  if (hijos.length) {
    $('#form-errores').replaceChildren(el('li', {},
      `Contiene ${hijos.length} elemento(s). Muévelos a otro lugar o elimínalos antes de borrar este.`));
    return;
  }
  if (!confirm(`¿Eliminar "${editando.data.titulo}"? Quedará en el historial de Git.`)) return;
  const dlg = $('#dlg-milestone');
  bloquearDialogo(dlg, true);
  try {
    await borrar(editando);
    dlg.close();
  } catch (err) {
    dlg.close();
    manejarError(err);
  } finally {
    bloquearDialogo(dlg, false);
  }
});

$('#btn-cancelar').addEventListener('click', () => $('#dlg-milestone').close());

$('#btn-agregar-hijo').addEventListener('click', () => {
  const padre = editando;
  $('#dlg-milestone').close();
  abrirMilestone(null, datosDeHijo(padre));
});

// ---------------------------------------------------------------- diálogo de conexión

function abrirConexion() {
  const f = $('#form-conexion');
  for (const campo of ['owner', 'repo', 'branch', 'path']) f[campo].value = st.config[campo] ?? '';
  f.token.value = '';
  const hayToken = !!localStorage.getItem(LS_TOKEN);
  f.token.placeholder = hayToken ? 'Token guardado (déjalo vacío para mantenerlo)' : 'github_pat_…';
  $('#btn-olvidar').hidden = !hayToken;
  $('#conexion-errores').replaceChildren();
  $('#dlg-conexion').showModal();
}

function aplicarConfig(cambios) {
  let guardada = {};
  try { guardada = JSON.parse(localStorage.getItem(LS_CONFIG)) || {}; } catch { /* ignorar */ }
  localStorage.setItem(LS_CONFIG, JSON.stringify({ ...guardada, ...cambios }));
  st.config = leerConfig();
  iniciarStore();
}

$('#form-conexion').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const valores = Object.fromEntries(['owner', 'repo', 'branch', 'path'].map((k) => [k, f[k].value.trim()]));
  if (!valores.owner || !valores.repo) {
    $('#conexion-errores').replaceChildren(el('li', {}, 'Completa usuario/organización y repositorio.'));
    return;
  }
  if (f.token.value.trim()) localStorage.setItem(LS_TOKEN, f.token.value.trim());
  $('#dlg-conexion').close();
  aplicarConfig({ ...valores, modo: 'github' });
});

$('#btn-demo').addEventListener('click', () => {
  $('#dlg-conexion').close();
  aplicarConfig({ modo: 'demo' });
});

$('#btn-olvidar').addEventListener('click', () => {
  localStorage.removeItem(LS_TOKEN);
  $('#dlg-conexion').close();
  toast('Token eliminado de este navegador', 'ok');
  if (exigirSesion()) return;
  iniciarStore();
});

$('#btn-conexion-cancelar').addEventListener('click', () => $('#dlg-conexion').close());

// ---------------------------------------------------------------- arranque

function iniciarStore() {
  st.store = crearStore(st.config);
  document.title = st.config.titulo;
  $('#titulo').textContent = st.config.titulo;
  renderConexion();
  cargar();
}

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));
$('#btn-recargar').addEventListener('click', () => cargar());
$('#btn-conexion').addEventListener('click', abrirConexion);
$('#btn-nuevo').addEventListener('click', () => (st.store.puedeEscribir ? abrirMilestone(null) : abrirConexion()));
// Al elegir, el selector suelta el foco: así las flechas vuelven a mover la línea de tiempo en vez de cambiar el filtro.
$('#filtro-responsable').addEventListener('change', (e) => { st.filtroResponsable = e.target.value; e.target.blur(); renderTodo(); });

// Al volver a la pestaña, recargar si los datos tienen más de 30 s (otro pudo haber cambiado algo).
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - st.ultimaCarga > 30_000) cargar();
});

// Publicado en el portal, el roadmap no se muestra sin token: se entra por la pared del portal,
// que después vuelve acá. En local (localhost) o en modo demo no hay pared.
function exigirSesion() {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (local || st.config.modo === 'demo' || localStorage.getItem(LS_TOKEN)) return false;
  location.replace(`/?volver=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
  return true;
}

if (!exigirSesion()) iniciarStore();
