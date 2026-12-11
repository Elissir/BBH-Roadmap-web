// Guarda el roadmap en Supabase (tabla public.roadmap): un elemento por fila.
// La sesión (login con Google) la maneja /sesion.js del portal.
//
// El resto de la página trabaja con items { id: "<clave>.json", sha, data } (el formato de cuando
// los datos eran archivos en GitHub): acá se traduce. `sha` es la columna `version`, que la base
// sube en cada cambio; al guardar se exige que siga igual, así no se pisa lo que cambió otro.
import { claveDe, normalizar, slug, validarMilestone } from './milestone.js';

export class ErrorConflicto extends Error {}

const COLUMNAS = 'id, titulo, inicio, fin, estado, padre, responsable, descripcion, version, actualizado, actualizado_por';

function aItem(fila) {
  const data = normalizar({
    titulo: fila.titulo, inicio: fila.inicio, fin: fila.fin, estado: fila.estado,
    padre: fila.padre, responsable: fila.responsable, descripcion: fila.descripcion,
  });
  return {
    id: `${fila.id}.json`,
    sha: fila.version,
    data,
    errores: validarMilestone(data),
    meta: { por: fila.actualizado_por, cuando: fila.actualizado },
  };
}

const aFila = (data) => ({
  titulo: data.titulo,
  inicio: data.inicio,
  fin: data.fin ?? null,
  estado: data.estado,
  padre: data.padre ?? null,
  responsable: data.responsable ?? null,
  descripcion: data.descripcion ?? null,
});

function fallar(error) {
  if (error.code === '23503') {
    throw new Error('Ese elemento tiene otros adentro (o el padre elegido no existe): muévelos antes.');
  }
  throw new Error(error.message || String(error));
}

export function crearStoreSupabase({ supabase, email }) {
  const tabla = () => supabase.from('roadmap');

  return {
    modo: 'supabase',
    puedeEscribir: true,
    descripcion: email,
    enlace: null,

    async usuario() { return email; },

    async listar() {
      const { data, error } = await tabla().select(COLUMNAS);
      if (error) fallar(error);
      return data.map(aItem);
    },

    async crear(data, idsExistentes) {
      const base = slug(data.titulo);
      let clave = base;
      for (let i = 2; ; i++) {
        if (!idsExistentes.has(`${clave}.json`)) {
          const { data: filas, error } = await tabla().insert({ id: clave, ...aFila(data) }).select(COLUMNAS);
          if (!error) return aItem(filas[0]);
          if (error.code !== '23505') fallar(error); // 23505: otro creó esa clave justo ahora
        }
        clave = `${base}-${i}`;
      }
    },

    async actualizar(item, data) {
      const { data: filas, error } = await tabla().update(aFila(data))
        .eq('id', claveDe(item.id)).eq('version', item.sha).select(COLUMNAS);
      if (error) fallar(error);
      if (!filas.length) throw new ErrorConflicto('Alguien cambió este elemento mientras tanto.');
      return aItem(filas[0]);
    },

    /** Varios elementos juntos y todo o nada (p. ej. mover una fase con lo que contiene). */
    async actualizarVarios(cambios) {
      const { data: filas, error } = await supabase.rpc('roadmap_actualizar_varios', {
        cambios: cambios.map((c) => ({ id: claveDe(c.item.id), version: c.item.sha, data: aFila(c.data) })),
      });
      if (error) {
        if (/conflicto/i.test(error.message)) throw new ErrorConflicto('Alguien cambió uno de estos elementos mientras tanto.');
        fallar(error);
      }
      return filas.map(aItem);
    },

    async borrar(item) {
      const { data: filas, error } = await tabla().delete()
        .eq('id', claveDe(item.id)).eq('version', item.sha).select('id');
      if (error) fallar(error);
      if (!filas.length) throw new ErrorConflicto('Alguien cambió este elemento mientras tanto.');
    },
  };
}
