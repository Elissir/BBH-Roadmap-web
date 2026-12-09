// Datos de ejemplo (fases -> milestones -> tareas), con fechas relativas a `base`.
// Los usa el modo demo; los archivos de data/milestones/ se generaron con esto mismo.
import { normalizar, sumarDias } from './milestone.js';

// [clave, padre, título, desde, hasta (null = hito), estado, responsable]
const FILAS = [
  ['preproduccion', null, 'Pre-producción', -150, -61, 'hecho', 'Ana'],
  ['documento-de-diseno', 'preproduccion', 'Documento de diseño', -150, -121, 'hecho', 'Ana'],
  ['concept-art-general', 'preproduccion', 'Concept art general', -130, -80, 'hecho', 'Lucía'],
  ['pitch-a-publisher', 'preproduccion', 'Pitch a publisher', -66, null, 'hecho', 'Ana'],

  ['prototipo', null, 'Prototipo', -60, 30, 'en-progreso', 'Marcos'],
  ['mecanicas-base', 'prototipo', 'Mecánicas base', -60, -32, 'hecho', 'Marcos'],
  ['movimiento-y-salto', 'mecanicas-base', 'Movimiento y salto', -60, -54, 'hecho', 'Marcos'],
  ['sistema-de-combate', 'mecanicas-base', 'Sistema de combate', -53, -40, 'hecho', 'Marcos'],
  ['camara', 'mecanicas-base', 'Cámara', -39, -32, 'hecho', 'Marcos'],
  ['nivel-1-bosque', 'prototipo', 'Nivel 1: Bosque', -31, -1, 'hecho', 'Lucía'],
  ['concept-del-bosque', 'nivel-1-bosque', 'Concept del bosque', -31, -25, 'hecho', 'Lucía'],
  ['greybox-del-bosque', 'nivel-1-bosque', 'Greybox del bosque', -24, -11, 'hecho', 'Marcos'],
  ['playtest-del-bosque', 'nivel-1-bosque', 'Playtest del bosque', -6, null, 'hecho', 'Ana'],
  ['nivel-2-cuevas', 'prototipo', 'Nivel 2: Cuevas', -7, 22, 'en-progreso', 'Lucía'],
  ['concept-de-cuevas', 'nivel-2-cuevas', 'Concept de cuevas', -7, -1, 'hecho', 'Lucía'],
  ['prototipo-de-cuevas', 'nivel-2-cuevas', 'Prototipo de cuevas', 0, 13, 'en-progreso', 'Marcos'],
  ['iluminacion-dinamica', 'nivel-2-cuevas', 'Iluminación dinámica', 7, 22, 'pendiente', 'Marcos'],
  ['vertical-slice', 'prototipo', 'Vertical slice', 30, null, 'pendiente', 'Ana'],

  ['produccion', null, 'Producción', 31, 240, 'pendiente', 'Ana'],
  ['arte-final-niveles-1-y-2', 'produccion', 'Arte final niveles 1 y 2', 31, 100, 'pendiente', 'Lucía'],
  ['niveles-3-a-6', 'produccion', 'Niveles 3 a 6', 60, 200, 'pendiente', 'Marcos'],
  ['audio-y-musica', 'produccion', 'Audio y música', 90, 220, 'pendiente', 'Ana'],
  ['alpha', 'produccion', 'Alpha', 150, null, 'pendiente', 'Ana'],
  ['beta', 'produccion', 'Beta', 225, null, 'pendiente', 'Ana'],

  ['port-a-consolas', null, 'Port a consolas', 180, 300, 'pendiente', 'Marcos'],
  ['port-switch', 'port-a-consolas', 'Port Switch', 180, 265, 'pendiente', 'Marcos'],
  ['port-playstation-y-xbox', 'port-a-consolas', 'Port PlayStation y Xbox', 200, 285, 'pendiente', 'Marcos'],
  ['certificacion', 'port-a-consolas', 'Certificación', 270, 300, 'pendiente', 'Ana'],

  ['lanzamiento', null, 'Lanzamiento', 320, null, 'pendiente', 'Ana'],
];

export function ejemplo(base) {
  return FILAS.map(([clave, padre, titulo, desde, hasta, estado, responsable]) => ({
    id: `${clave}.json`,
    data: normalizar({
      titulo,
      inicio: sumarDias(base, desde),
      fin: hasta === null ? undefined : sumarDias(base, hasta),
      estado,
      padre: padre ?? undefined,
      responsable,
    }),
  }));
}
