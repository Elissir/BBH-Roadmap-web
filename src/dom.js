// Mini helper para crear elementos. Todo el texto entra como textContent (nada de innerHTML),
// así que los datos del repo nunca se interpretan como HTML.
export function el(tag, attrs = {}, ...hijos) {
  const nodo = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) nodo.addEventListener(k.slice(2), v);
    else if (k === 'class') nodo.className = v;
    else nodo.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) {
    if (h === null || h === undefined || h === false) continue;
    nodo.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
  return nodo;
}

// ---------------------------------------------------------------- redibujado sin reemplazar nodos
//
// Chrome ata cada gesto (rueda, arrastre) al elemento que estaba bajo el cursor cuando empezó.
// Si en cada cuadro se tiraran los elementos y se crearan otros nuevos, el resto del gesto iría a
// un nodo que ya no está en la página y se perdería (a veces no hace zoom, a veces no se desplaza).
// Por eso se reutilizan los nodos existentes: se emparejan por identidad y solo se actualizan.

const MISMO_PAPEL = { 'zt-cabecera': 'zt-barra' }; // una fase que se abre sigue siendo el mismo nodo
const identidad = (n) =>
  n.nodeType === 1
    ? `${n.dataset.clave ?? n.dataset.bloque ?? ''}|${n.tagName}|${MISMO_PAPEL[n.classList[0]] ?? n.classList[0] ?? ''}`
    : `#${n.nodeType}`;

function igualar(viejo, nuevo) {
  if (viejo.nodeType !== 1) {
    if (viejo.data !== nuevo.data) viejo.data = nuevo.data;
    return;
  }
  for (const { name } of [...viejo.attributes]) if (!nuevo.hasAttribute(name)) viejo.removeAttribute(name);
  for (const { name, value } of nuevo.attributes) if (viejo.getAttribute(name) !== value) viejo.setAttribute(name, value);
  const vs = [...viejo.childNodes];
  const ns = [...nuevo.childNodes];
  ns.forEach((n, i) => {
    const v = vs[i];
    if (!v) viejo.append(n);
    else if (identidad(v) === identidad(n)) igualar(v, n);
    else viejo.replaceChild(n, v);
  });
  for (let i = ns.length; i < vs.length; i++) vs[i].remove();
}

/**
 * Deja en `padre` exactamente los nodos `nuevos` (en ese orden), reutilizando los que ya estaban
 * con la misma identidad (data-clave / data-bloque + etiqueta + primera clase).
 * Los nodos nuevos no deben llevar manejadores de eventos propios: usar delegación en el contenedor.
 */
export function sincronizar(padre, nuevos) {
  const disponibles = new Map();
  for (const v of padre.childNodes) {
    const k = identidad(v);
    if (!disponibles.has(k)) disponibles.set(k, []);
    disponibles.get(k).push(v);
  }
  const usados = new Set();
  let cursor = padre.firstChild;
  for (const n of nuevos) {
    const v = disponibles.get(identidad(n))?.shift();
    const nodo = v ?? n;
    if (v) { igualar(v, n); usados.add(v); }
    if (nodo === cursor) cursor = cursor.nextSibling;
    else padre.insertBefore(nodo, cursor);
  }
  for (const lista of disponibles.values()) for (const v of lista) if (!usados.has(v)) v.remove();
}
