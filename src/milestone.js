// Formato de un milestone y sus reglas de validación.
// Lo usan tanto la página (antes de guardar) como scripts/validate.js (en GitHub Actions),
// así que las reglas viven en un único lugar.

export const ESTADOS = {
  'pendiente':   { label: 'Pendiente',   color: '#64748b' },
  'en-progreso': { label: 'En progreso', color: '#2563eb' },
  'hecho':       { label: 'Hecho',       color: '#16a34a' },
  'bloqueado':   { label: 'Bloqueado',   color: '#dc2626' },
};

// Orden canónico de los campos al serializar (diffs más limpios en Git).
export const CAMPOS = ['titulo', 'inicio', 'fin', 'estado', 'padre', 'responsable', 'descripcion'];
const OPCIONALES = ['fin', 'padre', 'responsable', 'descripcion'];
const RE_CLAVE = /^[a-z0-9][a-z0-9-]*$/;

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function esFechaValida(s) {
  if (typeof s !== 'string' || !RE_FECHA.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Devuelve una lista de errores (vacía si el milestone es válido). */
export function validarMilestone(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return ['Debe ser un objeto JSON'];
  const errores = [];

  if (typeof m.titulo !== 'string' || !m.titulo.trim()) errores.push('"titulo" es obligatorio');

  if (!esFechaValida(m.inicio)) errores.push('"inicio" debe ser una fecha AAAA-MM-DD');

  if (m.fin !== undefined) {
    if (!esFechaValida(m.fin)) errores.push('"fin" debe ser una fecha AAAA-MM-DD');
    else if (esFechaValida(m.inicio) && m.fin < m.inicio) errores.push('"fin" no puede ser anterior a "inicio"');
  }

  if (typeof m.estado !== 'string' || !Object.hasOwn(ESTADOS, m.estado)) {
    errores.push(`"estado" debe ser uno de: ${Object.keys(ESTADOS).join(', ')}`);
  }

  for (const campo of ['responsable', 'descripcion']) {
    if (m[campo] !== undefined && typeof m[campo] !== 'string') errores.push(`"${campo}" debe ser texto`);
  }

  if (m.padre !== undefined && (typeof m.padre !== 'string' || !RE_CLAVE.test(m.padre))) {
    errores.push('"padre" debe ser el nombre de otro archivo, sin ".json" (p. ej. "prototipo")');
  }

  const desconocidos = Object.keys(m).filter((k) => !CAMPOS.includes(k));
  if (desconocidos.length) errores.push(`Campos desconocidos: ${desconocidos.join(', ')}`);

  return errores;
}

/** "prototipo.json" -> "prototipo": es lo que se pone en el campo "padre" de los hijos. */
export const claveDe = (id) => id.replace(/\.json$/, '');

/**
 * Reglas que dependen de varios archivos a la vez (la jerarquía).
 * Recibe [{ id, data }] ya válidos individualmente; devuelve Map(id -> [errores]).
 */
export function validarConjunto(items) {
  const porClave = new Map(items.map((i) => [claveDe(i.id), i]));
  const errores = new Map();
  const agregar = (id, msg) => errores.set(id, [...(errores.get(id) || []), msg]);

  for (const item of items) {
    const p = item.data.padre;
    if (!p) continue;
    const padre = porClave.get(p);
    if (!padre) { agregar(item.id, `"padre" apunta a "${p}", que no existe`); continue; }
    if (esHito(padre.data)) { agregar(item.id, `"padre" apunta a "${p}", que es un hito (sin "fin") y no puede contener elementos`); continue; }
    // Recorrer hacia arriba para detectar ciclos (A dentro de B dentro de A).
    const vistos = new Set([claveDe(item.id)]);
    for (let actual = padre; actual?.data.padre; actual = porClave.get(actual.data.padre)) {
      if (vistos.has(claveDe(actual.id))) { agregar(item.id, 'la jerarquía forma un ciclo'); break; }
      vistos.add(claveDe(actual.id));
    }
  }
  return errores;
}

/** Limpia un milestone: recorta textos, quita opcionales vacíos y ordena los campos. */
export function normalizar(m) {
  const limpio = {};
  for (const campo of CAMPOS) {
    let v = m[campo];
    if (typeof v === 'string') v = v.trim();
    if (OPCIONALES.includes(campo) && (v === undefined || v === null || v === '')) continue;
    limpio[campo] = v;
  }
  // Un "fin" igual a "inicio" es redundante: es un hito de un solo día.
  if (limpio.fin && limpio.fin === limpio.inicio) delete limpio.fin;
  return limpio;
}

export function serializar(m) {
  return JSON.stringify(normalizar(m), null, 2) + '\n';
}

/** Nombre de archivo a partir del título: "Beta cerrada" -> "beta-cerrada". */
export function slug(titulo) {
  const s = String(titulo)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return s || 'milestone';
}

export function sumarDias(fecha, n) {
  const d = new Date(fecha + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function diasEntre(desde, hasta) {
  return Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / 86400000);
}

export function hoy() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const esHito = (m) => !m.fin || m.fin === m.inicio;
export const finEfectivo = (m) => m.fin || m.inicio;
