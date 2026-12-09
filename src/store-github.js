// Guarda los milestones como archivos JSON en un repositorio de GitHub.
// Cada alta / cambio / baja es un commit hecho con el token de quien edita.
import { serializar, slug, validarMilestone } from './milestone.js';

const API = 'https://api.github.com';

export class ErrorConflicto extends Error {}

const b64aTexto = (b64) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

const textoAB64 = (texto) => {
  let bin = '';
  for (const byte of new TextEncoder().encode(texto)) bin += String.fromCharCode(byte);
  return btoa(bin);
};

/** SHA que Git le asigna a un archivo con este contenido (igual que `git hash-object`). */
export async function shaBlob(texto) {
  const contenido = new TextEncoder().encode(texto);
  const cabecera = new TextEncoder().encode(`blob ${contenido.length}\0`);
  const todo = new Uint8Array(cabecera.length + contenido.length);
  todo.set(cabecera);
  todo.set(contenido, cabecera.length);
  const hash = await crypto.subtle.digest('SHA-1', todo);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parsear(nombre, sha, texto) {
  try {
    const data = JSON.parse(texto);
    return { id: nombre, sha, data, errores: validarMilestone(data) };
  } catch (e) {
    return { id: nombre, sha, data: null, errores: [`JSON inválido: ${e.message}`] };
  }
}

export function crearStoreGitHub({ owner, repo, branch, path, token }) {
  const carpeta = path.replace(/^\/+|\/+$/g, '');
  const rutaContenido = (partes) =>
    `/repos/${owner}/${repo}/contents/${partes.filter(Boolean).map(encodeURIComponent).join('/')}`;
  const rutaCarpeta = rutaContenido(carpeta.split('/'));
  const rutaArchivo = (nombre) => rutaContenido([...carpeta.split('/'), nombre]);

  async function api(url, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(url.startsWith('http') ? url : API + url, {
      method, headers, cache: 'no-store', body: body && JSON.stringify(body),
    });
    if (!res.ok) {
      let mensaje = res.statusText;
      try { mensaje = (await res.json()).message || mensaje; } catch { /* sin cuerpo */ }
      // 409: el SHA que mandamos ya no es el último (otro cambió el archivo).
      // 422 + "sha": intentamos crear un archivo que ya existe.
      const conflicto = res.status === 409 || (res.status === 422 && /sha/i.test(mensaje));
      const err = conflicto
        ? new ErrorConflicto('Alguien cambió este milestone mientras tanto.')
        : new Error(`GitHub ${res.status}: ${mensaje}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  // Con token: una sola consulta GraphQL trae todos los archivos con su contenido.
  async function listarConToken() {
    const query = `query($owner:String!,$name:String!,$expr:String!){
      repository(owner:$owner,name:$name){
        object(expression:$expr){ ... on Tree { entries { name type oid object { ... on Blob { text } } } } }
      }
    }`;
    const res = await api('/graphql', {
      method: 'POST',
      body: { query, variables: { owner, name: repo, expr: `${branch}:${carpeta}` } },
    });
    if (res.errors?.length) throw new Error(`GitHub: ${res.errors[0].message}`);
    if (!res.data?.repository) throw new Error(`No se encontró ${owner}/${repo} (¿el token tiene acceso?)`);
    const entradas = res.data.repository.object?.entries ?? []; // carpeta inexistente = sin milestones
    return entradas
      .filter((e) => e.type === 'blob' && e.name.endsWith('.json'))
      .map((e) => parsear(e.name, e.oid, e.object?.text ?? ''));
  }

  // Sin token (solo lectura, repos públicos): API REST + archivos raw.
  async function listarSinToken() {
    let entradas;
    try {
      entradas = await api(`${rutaCarpeta}?ref=${encodeURIComponent(branch)}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      try {
        await api(`/repos/${owner}/${repo}`);
      } catch {
        throw new Error(`No se encontró ${owner}/${repo}. Si es privado, conecta un token.`);
      }
      return [];
    }
    const jsons = entradas.filter((e) => e.type === 'file' && e.name.endsWith('.json'));
    return Promise.all(jsons.map(async (e) => {
      const res = await fetch(e.download_url, { cache: 'no-store' });
      return parsear(e.name, e.sha, await res.text());
    }));
  }

  async function escribir(nombre, data, sha, mensaje) {
    const res = await api(rutaArchivo(nombre), {
      method: 'PUT',
      body: { message: mensaje, content: textoAB64(serializar(data)), branch, ...(sha && { sha }) },
    });
    return { id: nombre, sha: res.content.sha, data: JSON.parse(serializar(data)), errores: [] };
  }

  return {
    modo: 'github',
    puedeEscribir: !!token,
    descripcion: `${owner}/${repo}`,
    enlace: `https://github.com/${owner}/${repo}/commits/${encodeURIComponent(branch)}/${carpeta}`,

    async usuario() {
      if (!token) return null;
      return (await api('/user')).login;
    },

    listar: () => (token ? listarConToken() : listarSinToken()),

    crear(data, idsExistentes) {
      const base = slug(data.titulo);
      let nombre = `${base}.json`;
      for (let i = 2; idsExistentes.has(nombre); i++) nombre = `${base}-${i}.json`;
      return escribir(nombre, data, null, `Roadmap: crea "${data.titulo}"`);
    },

    actualizar(item, data) {
      return escribir(item.id, data, item.sha, `Roadmap: actualiza "${data.titulo}"`);
    },

    /**
     * Cambia varios archivos en UN solo commit (p. ej. mover una fase con todo lo que contiene).
     * Usa la API de Git de bajo nivel: árbol nuevo → commit → mover la rama.
     * cambios: [{ item, data }]. Si alguno de esos archivos cambió desde que se cargó, lanza ErrorConflicto.
     */
    async actualizarVarios(cambios, mensaje) {
      if (cambios.length === 1) return [await escribir(cambios[0].item.id, cambios[0].data, cambios[0].item.sha, mensaje)];
      const rama = branch.split('/').map(encodeURIComponent).join('/');
      const git = `/repos/${owner}/${repo}/git`;
      const textos = cambios.map((c) => serializar(c.data));

      for (let intento = 0; ; intento++) {
        const cabeza = (await api(`${git}/ref/heads/${rama}`)).object.sha;
        const commit = await api(`${git}/commits/${cabeza}`);

        // Control de conflictos: cada archivo debe seguir siendo la versión que vimos.
        const actuales = new Map((await api(`${rutaCarpeta}?ref=${cabeza}`)).map((e) => [e.name, e.sha]));
        const cambiado = cambios.find(({ item }) => actuales.get(item.id) !== item.sha);
        if (cambiado) throw new ErrorConflicto(`Alguien cambió "${cambiado.item.data.titulo}" mientras tanto.`);

        const arbol = await api(`${git}/trees`, {
          method: 'POST',
          body: {
            base_tree: commit.tree.sha,
            tree: cambios.map((c, i) => ({ path: `${carpeta}/${c.item.id}`, mode: '100644', type: 'blob', content: textos[i] })),
          },
        });
        const nuevo = await api(`${git}/commits`, {
          method: 'POST', body: { message: mensaje, tree: arbol.sha, parents: [cabeza] },
        });
        try {
          await api(`${git}/refs/heads/${rama}`, { method: 'PATCH', body: { sha: nuevo.sha, force: false } });
        } catch (e) {
          // 422 = la rama avanzó entre medio (otro commit). Se reintenta sobre la nueva punta.
          if (e.status === 422 && intento < 2) continue;
          throw e;
        }
        return Promise.all(cambios.map(async (c, i) => ({
          id: c.item.id, sha: await shaBlob(textos[i]), data: JSON.parse(textos[i]), errores: [],
        })));
      }
    },

    async borrar(item) {
      await api(rutaArchivo(item.id), {
        method: 'DELETE',
        body: { message: `Roadmap: elimina "${item.data?.titulo ?? item.id}"`, sha: item.sha, branch },
      });
    },
  };
}
