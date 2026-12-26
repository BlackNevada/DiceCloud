// Borra una o más librerías (documento + nodos) de tu Mongo local para poder reimportarlas.
// Por defecto SOLO MUESTRA qué se borraría. Con -y lo borra, tras guardar un respaldo en data/respaldo/.
//   node mantenimiento/borrar-libreria.js            → vista previa del SRD
//   node mantenimiento/borrar-libreria.js -y         → borra el SRD
//   node mantenimiento/borrar-libreria.js --ids=ID1,ID2 -y
const path = require('path');
const config = require('../config');
const { escribirJson } = require('../lib/fsx');
const { conMongo } = require('../lib/mongo');
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');

const ayuda = () => t('mant.borrar.ayuda', config.srd);

function leerArgs(argv) {
  const a = { ids: [], confirmar: false, ayuda: false };
  for (const raw of argv.slice(2)) {
    if (raw.startsWith('--ids=')) a.ids.push(...raw.slice(6).split(',').filter(Boolean));
    else if (raw.startsWith('--lang=')) continue; // lo procesa lib/cli-lang.js
    else if (raw === '--confirmar') a.confirmar = true;
    else if (raw === '--ayuda' || raw === '--help') a.ayuda = true;
    else if (/^-[a-z]+$/i.test(raw)) {
      for (const ch of raw.slice(1)) {
        if (ch === 'y') a.confirmar = true;
        else if (ch === 'h') a.ayuda = true;
        else throw new Error(t('mant.borrar.opcionDesconocidaLetra', ch, raw));
      }
    } else throw new Error(t('mant.borrar.opcionDesconocida', raw));
  }
  if (!a.ids.length) a.ids = [config.srd];
  return a;
}

// Nodos de la librería en el esquema local (root.id) y restos del esquema antiguo (ancestors.id)
const filtroNodos = (id) => ({ $or: [{ 'root.id': id }, { 'ancestors.id': id }] });

async function procesar(db, args) {
  const resultado = { borradas: 0, vistaPrevia: 0 };
  const sello = new Date().toISOString().replace(/[:.]/g, '-');

  for (const id of args.ids) {
    const lib = await db.collection('libraries').findOne({ _id: id });
    const nodos = await db.collection('libraryNodes').countDocuments(filtroNodos(id));
    const enColecciones = await db.collection('libraryCollections').countDocuments({ libraries: id });

    console.log(t('mant.borrar.libreria', id, lib ? lib.name : t('mant.borrar.sinDocumento')));
    console.log(t('mant.borrar.nodos', nodos, enColecciones ? t('mant.borrar.enColecciones', enColecciones) : ''));
    if (!lib && !nodos) { console.log(t('mant.borrar.nadaQueBorrar')); continue; }

    if (!args.confirmar) {
      console.log(t('mant.borrar.vistaPrevia'));
      resultado.vistaPrevia++;
      continue;
    }

    // Respaldo antes de borrar
    const nodosDocs = await db.collection('libraryNodes').find(filtroNodos(id)).toArray();
    const archivo = path.join(config.paths.data, 'respaldo', `${id}_${sello}.json`);
    escribirJson(archivo, { library: lib, libraryNodes: nodosDocs });
    console.log(t('mant.borrar.respaldo', archivo));

    const rn = await db.collection('libraryNodes').deleteMany(filtroNodos(id));
    const rl = await db.collection('libraries').deleteOne({ _id: id });
    const quedan = await db.collection('libraryNodes').countDocuments(filtroNodos(id));
    console.log(t('mant.borrar.borrados', rn.deletedCount, rl.deletedCount));
    if (quedan) console.warn(t('mant.borrar.quedan', quedan));
    else resultado.borradas++;
  }
  return resultado;
}

async function main() {
  const args = leerArgs(process.argv);
  if (args.ayuda) { console.log(ayuda()); return; }

  // Script destructivo: solo contra una base local
  if (!/(127\.0\.0\.1|localhost)/.test(config.mongo.url) && process.env.ALLOW_REMOTE !== '1') {
    throw new Error(t('mant.noLocal', config.mongo.url));
  }

  const r = await conMongo((db) => procesar(db, args));
  if (args.confirmar && r.borradas) {
    console.log(t('mant.borrar.paraReponer'));
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { leerArgs, procesar };
