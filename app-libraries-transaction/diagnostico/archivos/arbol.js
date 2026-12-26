// Muestra los hijos DIRECTOS de un nodo dentro de un archivo de librería (data/raw o data/v2), sin Mongo.
// Sirve para comparar cómo estaba el árbol en el export original (parent/order) y cómo quedó tras convertirlo (left/right).
//   node diagnostico/archivos/arbol.js "<archivo.json>" "Character Base"
const { leerJson } = require('../../lib/fsx');
const { esEsquemaNuevo } = require('../../lib/convert');
require('../../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../../lib/i18n');

// Hijos directos y cantidad de descendientes de cada uno, para cualquiera de los dos esquemas
function inspeccionar(nodes, nodo, nuevo) {
  if (!nuevo) {
    const porPadre = new Map();
    for (const n of nodes) (porPadre.get(n.parent?.id) ?? porPadre.set(n.parent?.id, []).get(n.parent?.id)).push(n);
    const contar = (id) => (porPadre.get(id) ?? []).reduce((s, h) => s + 1 + contar(h._id), 0);
    const hijos = (porPadre.get(nodo._id) ?? []).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return { hijos: hijos.map((h) => ({ nodo: h, desc: contar(h._id) })), total: contar(nodo._id) };
  }
  const desc = nodes.filter((n) => n.left > nodo.left && n.right < nodo.right).sort((a, b) => a.left - b.left);
  const hijos = [];
  let fin = -1;
  for (const d of desc) if (d.left > fin) { hijos.push(d); fin = d.right; } // el primero que no está dentro del hijo anterior
  return { hijos: hijos.map((h) => ({ nodo: h, desc: Math.max(0, (h.right - h.left - 1) / 2) })), total: desc.length };
}

function main() {
  const [archivo, texto] = process.argv.slice(2);
  if (!archivo || !texto) { console.log(t('diag.arbol.uso')); process.exitCode = 1; return; }
  const data = leerJson(archivo);
  const nodes = data.libraryNodes;
  const nuevo = esEsquemaNuevo(nodes);
  console.log(t('diag.arbol.cabecera', data.library.name, nodes.length, nuevo ? t('diag.arbol.esquemaLocal') : t('diag.arbol.esquemaWeb')));

  const re = new RegExp(texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const coinciden = nodes.filter((n) => re.test(n.name ?? '')).slice(0, 5);
  if (!coinciden.length) { console.log(t('diag.arbol.sinNodos', texto)); return; }

  for (const nodo of coinciden) {
    const r = inspeccionar(nodes, nodo, nuevo);
    console.log(t('diag.arbol.titNodo', nodo.type, JSON.stringify(nodo.name), nodo._id, r.hijos.length, r.total));
    r.hijos.forEach(({ nodo: h, desc }, i) => {
      const etiqueta = (h.type === 'reference' ? ` → ${h.cache?.node?.type}/${JSON.stringify(h.cache?.node?.name)} (${h.cache?.library?.name ?? '?'})` : '');
      console.log(t('diag.arbol.filaHijo', String(i + 1).padStart(2), h.type, JSON.stringify(h.name ?? h.cache?.node?.name ?? ''), etiqueta, desc));
    });
  }
}

if (require.main === module) main();
module.exports = { inspeccionar };
