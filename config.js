// Configuración del dashboard. Completa owner y repo con el repositorio donde viven los datos.
// Si lo dejas vacío y la página está en GitHub Pages (usuario.github.io/repo), se detecta solo.
// Sin repo configurado, la página arranca en modo demo (datos guardados solo en tu navegador).
export default {
  owner: 'Elissir',         // organización de GitHub dueña de los datos
  repo: 'BBH-Roadmap',      // repo (privado) donde viven los datos
  branch: 'main',            // rama donde se guardan los cambios
  path: 'data/milestones',   // carpeta con un .json por milestone
  titulo: 'BBH Roadmap',
};
