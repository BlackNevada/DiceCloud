// Importa data/colecciones.json en libraryCollections y suscribe a tu usuario local.
const { leerJson } = require('./lib/fsx');
const config = require('./config');
const { conMongo, usuarioLocalValido } = require('./lib/mongo');

async function main() {
  const colecciones = leerJson(config.paths.colecciones);
  if (!Array.isArray(colecciones)) throw new Error('colecciones.json debe ser un arreglo de colecciones');

  await conMongo(async (db) => {
    if (!(await usuarioLocalValido(db))) { process.exitCode = 1; return; }

    const idsColecciones = [];
    for (const c of colecciones) {
      if (!c._id || !Array.isArray(c.libraries)) {
        console.warn(`⚠️ Colección inválida, se omite: ${c.name ?? c._id}`);
        continue;
      }
      const ids = c.libraries;
      const locales = new Set(
        (await db.collection('libraries').find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray()).map((l) => l._id)
      );
      const conNodos = new Set(
        (await db.collection('libraryNodes').aggregate([
          { $match: { 'root.id': { $in: ids } } },
          { $group: { _id: '$root.id' } },
        ]).toArray()).map((x) => x._id)
      );
      const faltan = ids.filter((id) => !locales.has(id));

      console.log(`\n${c.name}`);
      console.log(`  Librerías en la colección: ${ids.length} | existen en tu local: ${locales.size} | con nodos: ${conNodos.size}`);
      if (faltan.length) console.log(`  ⚠️ No existen en tu local: ${faltan.join(', ')}`);

      // Dueño local; sin permisos ni datos de mercado remotos
      const doc = { ...c, owner: config.localUserId, writers: [], readers: [], showInMarket: false, subscriberCount: 0 };
      if (!config.dryRun) {
        await db.collection('libraryCollections').replaceOne({ _id: doc._id }, doc, { upsert: true });
        console.log('  ✅ Colección escrita');
      }
      idsColecciones.push(doc._id);
    }

    if (!config.dryRun && !config.noSubscribe && idsColecciones.length) {
      await db.collection('users').updateOne(
        { _id: config.localUserId },
        { $addToSet: { subscribedLibraryCollections: { $each: idsColecciones } } }
      );
      console.log(`\n✅ Usuario suscrito a ${idsColecciones.length} colecciones`);
    }
    if (config.dryRun) console.log('\nDRY_RUN: no se escribió nada.');
  });
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
