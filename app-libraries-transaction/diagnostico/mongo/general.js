// Diagnóstico de solo lectura de tu base local (no modifica nada ni imprime credenciales).
const { srd } = require('../../config');
const { conMongo } = require('../../lib/mongo');
require('../../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../../lib/i18n');

const LIB_ID = process.env.LIB_ID || srd;
const sinPesados = { projection: { icon: 0, cache: 0 } };

async function main() {
  await conMongo(async (db) => {
    console.log(t('diag.gen.titColecciones'));
    console.log((await db.listCollections().toArray()).map((c) => c.name).sort().join(', '));

    console.log(t('diag.gen.titMigraciones'));
    console.log(JSON.stringify(await db.collection('migrations').find({}).toArray()));

    console.log(t('diag.gen.titLibrerias'));
    const libs = await db.collection('libraries').find({}, { projection: { name: 1, owner: 1, public: 1 } }).toArray();
    const esquemaLocal = new Map(
      (await db.collection('libraryNodes').aggregate([{ $group: { _id: '$root.id', n: { $sum: 1 } } }]).toArray()).map((x) => [x._id, x.n])
    );
    const esquemaWeb = new Map(
      (await db.collection('libraryNodes').aggregate([
        { $match: { 'ancestors.0.id': { $exists: true } } },
        { $group: { _id: { $arrayElemAt: ['$ancestors.id', 0] }, n: { $sum: 1 } } },
      ]).toArray()).map((x) => [x._id, x.n])
    );
    const conParentId = new Map(
      (await db.collection('libraryNodes').aggregate([{ $match: { parentId: { $exists: true } } }, { $group: { _id: '$root.id', n: { $sum: 1 } } }]).toArray()).map((x) => [x._id, x.n])
    );
    const conParent = new Map(
      (await db.collection('libraryNodes').aggregate([
        { $match: { parent: { $exists: true }, 'ancestors.0.id': { $exists: true } } },
        { $group: { _id: { $arrayElemAt: ['$ancestors.id', 0] }, n: { $sum: 1 } } },
      ]).toArray()).map((x) => [x._id, x.n])
    );
    console.log(t('diag.gen.total', libs.length));
    for (const l of libs) {
      const local = esquemaLocal.get(l._id) ?? 0;
      const web = esquemaWeb.get(l._id) ?? 0;
      const mixto = local && web ? t('diag.gen.mezclaEsquemas') : '';
      console.log(` - ${l._id} | ${l.name} | owner=${l.owner} | public=${l.public} | master(parent/ancestors)=${web} | develop(root/parentId)=${local} | parent=${conParent.get(l._id) ?? 0} | parentId=${conParentId.get(l._id) ?? 0}${mixto}`);
    }

    console.log(t('diag.gen.titLibreria', LIB_ID));
    const lib = await db.collection('libraries').findOne({ _id: LIB_ID }, { projection: { description: 0 } });
    console.log(lib ? JSON.stringify(lib) : t('diag.gen.noExiste'));
    const totalLocal = await db.collection('libraryNodes').countDocuments({ 'root.id': LIB_ID });
    const totalWeb = await db.collection('libraryNodes').countDocuments({ 'ancestors.0.id': LIB_ID });
    const sinRef = await db.collection('libraryNodes').countDocuments({
      $or: [{ 'root.id': LIB_ID }, { 'ancestors.0.id': LIB_ID }],
      type: 'reference',
      ref: { $exists: false },
    });
    console.log(t('diag.gen.conteoNodos', totalWeb, totalLocal, sinRef));
    const ejemplo = await db.collection('libraryNodes').findOne({
      $or: [{ 'root.id': LIB_ID }, { 'ancestors.0.id': LIB_ID }],
      type: 'folder',
    }, sinPesados);
    console.log(t('diag.gen.nodoEjemplo'), ejemplo ? JSON.stringify(ejemplo) : t('diag.gen.sinNodos'));

    console.log(t('diag.gen.titColeccionesLib'));
    const cols = await db.collection('libraryCollections').find({}).toArray();
    if (!cols.length) console.log(t('diag.gen.ninguna'));
    for (const c of cols) {
      const ids = c.libraries ?? [];
      const existen = ids.filter((id) => libs.some((l) => l._id === id)).length;
      const conNodos = ids.filter((id) => esquemaWeb.get(id) || esquemaLocal.get(id)).length;
      console.log(t('diag.gen.lineaColeccion', c._id, c.name, ids.length, existen, conNodos));
    }

    console.log(t('diag.gen.titUsuarios'));
    for (const u of await db.collection('users').find({}).limit(5).toArray()) {
      const claves = Object.keys(u).filter((k) => k !== 'services');
      console.log(` - ${u._id} | ${u.username ?? u.emails?.[0]?.address ?? ''}`);
      for (const k of claves.filter((k) => /subscri|librar/i.test(k))) console.log(`   ${k}:`, JSON.stringify(u[k]));
    }
  });
}

main().catch((err) => {
  console.error(t('common.error', err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
