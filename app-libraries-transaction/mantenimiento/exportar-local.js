// Exporta librerías desde TU servidor local (Mongo) a JSON, en el mismo formato { library, libraryNodes }.
// Solo lectura. Úsalo para respaldar ediciones hechas a mano en la app (p. ej. la raza Otterfolk) ANTES de
// regenerar o reimportar nada. Escribe en data/respaldo-local/, nunca en data/raw ni data/v2.
//   MONGO_URL=mongodb://127.0.0.1:3011/meteor node mantenimiento/exportar-local.js --solo=Otterfolk
//   node mantenimiento/exportar-local.js --ids=4aBCGn5jDoEC3XZdL,PTEofoSHE2C4wC6GJ
//   node mantenimiento/exportar-local.js --todas
const path = require('path');
const config = require('../config');
const { escribirJson, safeName } = require('../lib/fsx');
const { conMongo } = require('../lib/mongo');
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Pura: ordena los nodos según el esquema en que vengan (develop: left; web/master: order)
function ordenar(nodes) {
  const local = nodes.some((n) => typeof n.left === 'number');
  return [...nodes].sort((a, b) => (local ? a.left - b.left : (a.order ?? 0) - (b.order ?? 0)));
}

async function exportarLibreria(db, lib) {
  const nodos = await db.collection('libraryNodes').find({ $or: [{ 'root.id': lib._id }, { 'ancestors.0.id': lib._id }] }).toArray();
  const esquema = nodos.some((n) => n.root) ? 'develop' : nodos.some((n) => n.ancestors) ? 'web' : t('mant.exportar.esquemaVacia');
  const archivo = path.join(config.paths.data, 'respaldo-local', `${safeName(lib.name ?? lib._id)}_${lib._id}.json`);
  escribirJson(archivo, { library: lib, libraryNodes: ordenar(nodos) });
  return { nombre: lib.name, id: lib._id, nodos: nodos.length, esquema, archivo };
}

async function main() {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? '').slice(k.length + 3);
  const ids = arg('ids').split(',').filter(Boolean);
  const solo = arg('solo');
  const todas = process.argv.includes('--todas');
  if (!ids.length && !solo && !todas) {
    console.log(t('mant.exportar.uso'));
    process.exitCode = 1;
    return;
  }
  await conMongo(async (db) => {
    const filtro = todas ? {} : ids.length ? { _id: { $in: ids } } : { name: { $regex: escapar(solo), $options: 'i' } };
    const libs = await db.collection('libraries').find(filtro).toArray();
    if (!libs.length) { console.log(t('mant.exportar.ninguna')); return; }
    for (const lib of libs) {
      const r = await exportarLibreria(db, lib);
      console.log(t('mant.exportar.fila', r.nodos, r.esquema, r.nombre, r.id, r.archivo));
    }
  });
}

if (require.main === module) {
  main().catch((err) => { console.error(t('common.error', err instanceof Error ? err.message : String(err))); process.exit(1); });
}
module.exports = { ordenar, exportarLibreria };
