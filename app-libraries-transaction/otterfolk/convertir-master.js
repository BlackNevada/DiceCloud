// Convierte la salida v2 de Otterfolk (root/left/right) al esquema master
// (parent/ancestors/order), listo para importar con --web.
const path = require('path');
const config = require('../config');
const { leerJson, escribirJson, listarJson, safeName } = require('../lib/fsx');

const NOMBRE = 'Otterfolk and other races';

function convertir(data) {
  const { library, libraryNodes } = data;
  if (!library?._id || library.name !== NOMBRE || !Array.isArray(libraryNodes) || !libraryNodes.length) {
    throw new Error(`Se esperaba una librería "${NOMBRE}" con nodos`);
  }

  const source = [...libraryNodes].sort((a, b) => a.left - b.left);
  const ids = new Set();
  const ancestryById = new Map();
  const converted = [];

  for (const [order, node] of source.entries()) {
    if (!node._id || ids.has(node._id)) {
      throw new Error(`Falta un _id único en el nodo de orden ${order}`);
    }
    if (!Number.isFinite(node.left) || !Number.isFinite(node.right) || node.left >= node.right) {
      throw new Error(`left/right no válidos en el nodo ${node._id}`);
    }

    ids.add(node._id);
    const parentId = node.parentId;
    let parent;
    let ancestors;
    if (parentId) {
      const parentAncestors = ancestryById.get(parentId);
      if (!parentAncestors) {
        throw new Error(`El padre ${parentId} debe preceder al nodo ${node._id} en el árbol`);
      }
      parent = { id: parentId, collection: 'libraryNodes' };
      ancestors = [...parentAncestors, parent];
    } else {
      parent = { id: library._id, collection: 'libraries' };
      ancestors = [parent];
    }

    const camposEstructurales = new Set(['root', 'left', 'right', 'parentId', 'parent', 'ancestors', 'order']);
    const fields = Object.fromEntries(Object.entries(node).filter(([key]) => !camposEstructurales.has(key)));
    converted.push({ ...fields, parent, ancestors, order });
    ancestryById.set(node._id, ancestors);
  }

  const otterfolk = converted.find((node) => node.name === 'Otterfolk');
  if (otterfolk?.type !== 'folder' || otterfolk.fillSlots !== true ||
      !otterfolk.libraryTags?.includes('race') || otterfolk.libraryTags.includes('LoV')) {
    throw new Error('Otterfolk debe rellenar slots con la etiqueta "race" y sin "LoV"');
  }

  return { library, libraryNodes: converted };
}

function main() {
  const archivos = listarJson(config.paths.v2);
  const candidatos = archivos.filter((archivo) => {
    const data = leerJson(path.join(config.paths.v2, archivo));
    return data.library?.name === NOMBRE;
  });
  if (candidatos.length !== 1) {
    throw new Error(`Se esperaba exactamente un JSON de "${NOMBRE}" en ${config.paths.v2}; encontrados: ${candidatos.length}`);
  }

  const data = convertir(leerJson(path.join(config.paths.v2, candidatos[0])));
  const destino = path.join(config.paths.raw, `${safeName(data.library.name)}_${data.library._id}.json`);
  escribirJson(destino, data);
  console.log(`✅ ${data.libraryNodes.length} nodos convertidos al esquema master → ${destino}`);
  console.log('Importar con: npm run importar -- --web --librerias');
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

module.exports = { convertir };
