// Lógica de importación a la base Mongo local. La usa importar.js (librerías y/o colecciones).
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { leerJson, listarJson } = require('./fsx');
const { t } = require('./i18n');

const msg = (err) => (err instanceof Error ? err.message : String(err));

// ---------- Librerías: JSON de esquema web o local → libraries + libraryNodes ----------
// master usa ancestors/parent/order; develop usa root/left/right/parentId.
function validarBiblioteca({ library, libraryNodes }, esquema, archivo) {
  if (!library?._id || !Array.isArray(libraryNodes)) {
    throw new Error(t('import.v.faltaLibrary', archivo));
  }

  const ids = new Set(libraryNodes.map((n) => n._id));
  if (ids.size !== libraryNodes.length || ids.has(undefined)) {
    throw new Error(t('import.v.idsDuplicados', archivo));
  }
  const nodesById = new Map(libraryNodes.map((node) => [node._id, node]));

  const id = (value) => typeof value === 'string' && value.length > 0;
  for (const node of libraryNodes) {
    if (!id(node._id)) throw new Error(t('import.v.nodoSinId', archivo));
    if (esquema === 'web') {
      if (node.root || !Array.isArray(node.ancestors) || !Number.isFinite(node.order) ||
          !node.parent?.id || !['libraries', 'libraryNodes'].includes(node.parent.collection)) {
        throw new Error(t('import.v.noEsquemaMaster', archivo, node._id));
      }
      if (node.ancestors[0]?.id !== library._id || node.ancestors[0]?.collection !== 'libraries') {
        throw new Error(t('import.v.noPertenece', archivo, node._id, library._id));
      }
      const lastAncestor = node.ancestors.at(-1);
      if (lastAncestor?.id !== node.parent.id || lastAncestor?.collection !== node.parent.collection) {
        throw new Error(t('import.v.parentInconsistente', archivo, node._id));
      }
      const seenAncestors = new Set([library._id]);
      for (let i = 1; i < node.ancestors.length; i++) {
        const ancestorRef = node.ancestors[i];
        const previousRef = node.ancestors[i - 1];
        const ancestor = nodesById.get(ancestorRef.id);
        if (ancestorRef.collection !== 'libraryNodes' || !ancestor || seenAncestors.has(ancestorRef.id) ||
            ancestor.parent?.id !== previousRef.id || ancestor.parent?.collection !== previousRef.collection) {
          throw new Error(t('import.v.cadenaInvalida', archivo, node._id));
        }
        seenAncestors.add(ancestorRef.id);
      }
    } else if (!node.root || node.root.id !== library._id || node.ancestors ||
        !Number.isFinite(node.left) || !Number.isFinite(node.right) || node.left >= node.right ||
        (node.parentId !== undefined && !ids.has(node.parentId))) {
      throw new Error(t('import.v.noEsquemaLocal', archivo, node._id));
    }
  }

  if (esquema === 'local') {
    const posiciones = new Set();
    const pila = [];
    for (const node of [...libraryNodes].sort((a, b) => a.left - b.left)) {
      if (posiciones.has(node.left) || posiciones.has(node.right)) {
        throw new Error(t('import.v.posicionesRepetidas', archivo));
      }
      posiciones.add(node.left);
      posiciones.add(node.right);
      while (pila.length && pila[pila.length - 1].right < node.left) pila.pop();
      const parentId = pila.at(-1)?._id;
      if ((node.parentId ?? null) !== (parentId ?? null) ||
          (pila.length && node.right >= pila[pila.length - 1].right)) {
        throw new Error(t('import.v.parentIdNoCoincide', archivo, node._id));
      }
      pila.push(node);
    }
  }
}

function filtroEsquemaOpuesto(esquema) {
  return esquema === 'web'
    ? { root: { $exists: true }, ancestors: { $exists: false } }
    : { ancestors: { $exists: true }, root: { $exists: false } };
}

async function importarLibrerias(db, { dryRun, esquema = 'web', migrarEsquema = false, solo = [] }) {
  const resumen = { librerias: 0, nodos: 0, conProblemas: 0, error: null };
  const dir = esquema === 'web' ? config.paths.raw : config.paths.v2;
  const campoConteo = esquema === 'web' ? 'ancestors.id' : 'root.id';

  // Leer todo primero: así sabemos qué librerías vienen en la carpeta
  const contenidos = [];
  for (const archivo of listarJson(dir)) {
    if (archivo.includes('_INCOMPLETA')) {
      console.warn(t('import.omiteIncompleta', archivo));
      continue;
    }
    try {
      contenidos.push({ archivo, data: leerJson(path.join(dir, archivo)) });
    } catch (err) {
      console.error(t('import.noSeLeyo', archivo, msg(err)));
      resumen.conProblemas++;
    }
  }
  if (!contenidos.length) {
    resumen.error = t('import.sinArchivos', dir, esquema === 'local' ? t('import.sugiereConvertir') : '');
    return resumen;
  }
  if (resumen.conProblemas) {
    resumen.error = t('import.jsonIlegible');
    return resumen;
  }

  const idsEnCarpeta = new Set();
  const idsNodoEnCarpeta = new Set();
  try {
    for (const { archivo, data } of contenidos) {
      validarBiblioteca(data, esquema, archivo);
      if (idsEnCarpeta.has(data.library._id)) throw new Error(t('import.libDuplicada', archivo, data.library._id));
      idsEnCarpeta.add(data.library._id);
      for (const node of data.libraryNodes) {
        if (idsNodoEnCarpeta.has(node._id)) throw new Error(t('import.nodoDuplicado', archivo, node._id));
        idsNodoEnCarpeta.add(node._id);
      }
    }
  } catch (err) {
    resumen.error = t('import.validacionFallida', msg(err));
    return resumen;
  }

  const nodos = db.collection('libraryNodes');
  const filtroOpuesto = filtroEsquemaOpuesto(esquema);
  const esquemaOpuesto = esquema === 'web' ? 'local' : 'web';
  const libsOpuestas = await nodos.aggregate([
    { $match: filtroOpuesto },
    { $group: { _id: esquemaOpuesto === 'local' ? '$root.id' : { $arrayElemAt: ['$ancestors.id', 0] }, count: { $sum: 1 } } },
    { $match: { _id: { $ne: null } } },
  ]).toArray();
  const libsOpuestasFuera = libsOpuestas.filter((x) => !idsEnCarpeta.has(x._id));
  if (libsOpuestas.length && (!migrarEsquema || libsOpuestasFuera.length)) {
    const detalle = libsOpuestasFuera.length
      ? t('import.opuestasFuera', libsOpuestasFuera.length, esquemaOpuesto)
      : t('import.opuestasNodos', libsOpuestas.reduce((sum, x) => sum + x.count, 0), esquemaOpuesto);
    resumen.error = t('import.opuestasError', detalle);
    return resumen;
  }
  if (libsOpuestas.length && migrarEsquema) {
    console.warn(t('import.migracionAviso', libsOpuestas.length, esquemaOpuesto));
  }

  // --solo=texto: solo se escriben los archivos cuyo nombre, nombre de librería o id contengan alguno de esos textos
  // (la validación previa y la comprobación de esquemas siguen cubriendo TODOS los archivos de la carpeta)
  const aEscribir = !solo.length ? contenidos : contenidos.filter(({ archivo, data }) =>
    solo.some((texto) => `${archivo} ${data.library?.name ?? ''} ${data.library?._id ?? ''}`.toLowerCase().includes(texto.toLowerCase())));
  if (solo.length) {
    console.log(t('import.soloResumen', solo.join(','), aEscribir.length, contenidos.length));
    if (!aEscribir.length) { resumen.error = t('import.soloSinCoincidencia', dir, solo.join(',')); return resumen; }
  }

  for (const { archivo, data } of aEscribir) {
    console.log(t('import.procesando', archivo));
    try {
      const { library, libraryNodes } = data;

      const refs = libraryNodes.filter((n) => n.type === 'reference');
      const sinRef = refs.filter((n) => !n.ref).length;
      const externas = refs.filter((n) => {
        const id = n.cache?.library?.id;
        return !id || !idsEnCarpeta.has(id);
      });
      console.log(t('import.infoNodos', libraryNodes.length, refs.length, sinRef, externas.length));

      if (dryRun) {
        console.log(t('import.dryRunNoEscribe'));
        resumen.librerias++;
        resumen.nodos += libraryNodes.length;
        continue;
      }

      // Librería: dueño local, sin permisos ni datos de mercado remotos
      const lib = { ...library, owner: config.localUserId, writers: [], readers: [], showInMarket: false, subscriberCount: 0 };
      await db.collection('libraries').replaceOne({ _id: lib._id }, lib, { upsert: true });

      // Nodos en lotes (replaceOne: sobrescribe el documento completo)
      const ops = libraryNodes.map((n) => ({ replaceOne: { filter: { _id: n._id }, replacement: n, upsert: true } }));
      for (let i = 0; i < ops.length; i += config.importChunk) {
        await nodos.bulkWrite(ops.slice(i, i + config.importChunk), { ordered: false });
      }

      const guardados = await nodos.countDocuments({ [campoConteo]: lib._id });
      const ok = guardados === libraryNodes.length;
      console.log(t('import.enArchivoVsMongo', ok ? '✅' : '⚠️', libraryNodes.length, guardados));
      const incompatibles = await nodos.countDocuments({ ...filtroOpuesto, [esquema === 'web' ? 'root.id' : 'ancestors.0.id']: lib._id });
      if (incompatibles) {
        console.error(t('import.quedanIncompatibles', incompatibles, esquemaOpuesto));
        resumen.conProblemas++;
      }
      resumen.librerias++;
      resumen.nodos += libraryNodes.length;
      if (!ok) resumen.conProblemas++;
    } catch (err) {
      console.error(t('import.errProcesar', archivo, msg(err)));
      resumen.conProblemas++;
    }
  }
  return resumen;
}

// ---------- Colecciones: data/colecciones.json → libraryCollections (+ suscripción del usuario) ----------
async function importarColecciones(db, { dryRun, sinSuscribir, esquema = 'web' }) {
  const resumen = { colecciones: 0, librerias: 0, existen: 0, conNodos: 0, suscrito: false, error: null };

  if (!fs.existsSync(config.paths.colecciones)) {
    resumen.error = t('import.noExisteColecciones', config.paths.colecciones);
    return resumen;
  }
  let colecciones;
  try {
    colecciones = leerJson(config.paths.colecciones);
  } catch (err) {
    resumen.error = t('import.noSeLeyoColecciones', msg(err));
    return resumen;
  }
  if (!Array.isArray(colecciones)) {
    resumen.error = t('import.coleccionesNoArreglo');
    return resumen;
  }

  const idsColecciones = [];
  for (const c of colecciones) {
    if (!c._id || !Array.isArray(c.libraries)) {
      console.warn(t('import.coleccionInvalida', c.name ?? c._id));
      continue;
    }
    const ids = c.libraries;
    const locales = new Set(
      (await db.collection('libraries').find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray()).map((l) => l._id)
    );
    const campoRaiz = esquema === 'web' ? 'ancestors.0.id' : 'root.id';
    const conNodos = new Set(
      (await db.collection('libraryNodes').aggregate([
        { $match: { [campoRaiz]: { $in: ids } } },
        { $group: { _id: `$${campoRaiz}` } },
      ]).toArray()).map((x) => x._id)
    );
    const faltan = ids.filter((id) => !locales.has(id));

    console.log(`\n${c.name}`);
    console.log(t('import.infoColeccion', ids.length, locales.size, conNodos.size));
    if (faltan.length) console.log(t('import.faltanLocal', faltan.join(', ')));

    // Dueño local; sin permisos ni datos de mercado remotos
    const doc = { ...c, owner: config.localUserId, writers: [], readers: [], showInMarket: false, subscriberCount: 0 };
    if (!dryRun) {
      await db.collection('libraryCollections').replaceOne({ _id: doc._id }, doc, { upsert: true });
      console.log(t('import.coleccionEscrita'));
    }
    idsColecciones.push(doc._id);
    resumen.colecciones++;
    resumen.librerias += ids.length;
    resumen.existen += locales.size;
    resumen.conNodos += conNodos.size;
  }

  if (!dryRun && !sinSuscribir && idsColecciones.length) {
    await db.collection('users').updateOne(
      { _id: config.localUserId },
      { $addToSet: { subscribedLibraryCollections: { $each: idsColecciones } } }
    );
    resumen.suscrito = true;
    console.log(t('import.suscrito', idsColecciones.length));
  }
  if (dryRun) console.log(t('import.dryRunColecciones'));
  return resumen;
}

module.exports = { importarLibrerias, importarColecciones, validarBiblioteca, filtroEsquemaOpuesto };
