// Modo demo: misma interfaz que el store de GitHub, pero guarda en localStorage.
// Sirve para probar la página sin repo ni token.
import { ejemplo } from './ejemplo.js';
import { hoy, normalizar, slug, validarMilestone } from './milestone.js';

const CLAVE = 'roadmap-demo-datos-v2';

const leer = () => {
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE));
    if (Array.isArray(guardado)) return guardado;
  } catch { /* datos corruptos: se regeneran */ }
  const datos = ejemplo(hoy());
  localStorage.setItem(CLAVE, JSON.stringify(datos));
  return datos;
};
const guardar = (datos) => localStorage.setItem(CLAVE, JSON.stringify(datos));
const esperar = () => new Promise((r) => setTimeout(r, 120));
const aItem = ({ id, data }) => ({ id, sha: id, data, errores: validarMilestone(data) });

export function crearStoreDemo() {
  return {
    modo: 'demo',
    puedeEscribir: true,
    descripcion: 'Demo · solo en este navegador',
    enlace: null,
    usuario: async () => null,

    async listar() {
      await esperar();
      return leer().map(aItem);
    },

    async crear(data, idsExistentes) {
      await esperar();
      const base = slug(data.titulo);
      let id = `${base}.json`;
      for (let i = 2; idsExistentes.has(id); i++) id = `${base}-${i}.json`;
      const registro = { id, data: normalizar(data) };
      guardar([...leer(), registro]);
      return aItem(registro);
    },

    async actualizar(item, data) {
      await esperar();
      const registro = { id: item.id, data: normalizar(data) };
      guardar(leer().map((r) => (r.id === item.id ? registro : r)));
      return aItem(registro);
    },

    async actualizarVarios(cambios) {
      await esperar();
      const nuevos = new Map(cambios.map(({ item, data }) => [item.id, { id: item.id, data: normalizar(data) }]));
      guardar(leer().map((r) => nuevos.get(r.id) ?? r));
      return [...nuevos.values()].map(aItem);
    },

    async borrar(item) {
      await esperar();
      guardar(leer().filter((r) => r.id !== item.id));
    },

    reiniciar() {
      localStorage.removeItem(CLAVE);
    },
  };
}
