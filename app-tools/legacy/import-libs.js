// Importa data/v2/*.json en la base Mongo local (librerías + nodos).
// Las colecciones (agrupaciones de librerías) se importan aparte: npm run importar:colecciones
const path = require('path');
const config = require('./config');
const { leerJson, listarJson } = require('./lib/fsx');
const { conMongo, usuarioLocalValido } = require('./lib/mongo');

async function main() {
  await conMongo(async (db) => {
    if (!(await usuarioLocalValido(db))) { process.exitCode = 1; return; }

    // Leer todo primero: así sabemos qué librerías vienen en la carpeta
    const contenidos = [];
    for (const archivo of listarJson(config.paths.v2)) {
      try {
        contenidos.push({ archivo, data: leerJson(path.join(config.paths.v2, archivo)) });
      } catch (err) {
        console.error(`No se pudo leer ${archivo}:`, err instanceof Error ? err.message : String(err));
      }
    }
    if (!contenidos.length) {
      console.error(`No hay archivos .json en ${config.paths.v2} (¿ejecutaste npm run convertir?)`);
      process.exitCode = 1;
      return;
    }
    const idsEnCarpeta = new Set(contenidos.map((c) => c.data.library?._id).filter(Boolean));

    for (const { archivo, data } of contenidos) {
      console.log(`\nProcesando: ${archivo}...`);
      try {
        const { library, libraryNodes } = data;
        if (!library?._id || !Array.isArray(libraryNodes)) {
          console.warn('  ⚠️ Formato inesperado (falta library o libraryNodes), se omite.');
          continue;
        }

        const refs = libraryNodes.filter((n) => n.type === 'reference');
        const sinRef = refs.filter((n) => !n.ref).length;
        const externas = refs.filter((n) => {
          const id = n.cache?.library?.id;
          return !id || !idsEnCarpeta.has(id);
        });
        console.log(`  Nodos: ${libraryNodes.length} | references: ${refs.length} (${sinRef} sin destino, ${externas.length} apuntan a librerías que no están en la carpeta)`);

        if (config.dryRun) { console.log('  DRY_RUN: no se escribe nada.'); continue; }

        // Librería: dueño local, sin permisos ni datos de mercado remotos
        const lib = { ...library, owner: config.localUserId, writers: [], readers: [], showInMarket: false, subscriberCount: 0 };
        await db.collection('libraries').replaceOne({ _id: lib._id }, lib, { upsert: true });

        // Nodos en lotes (replaceOne: sobrescribe el documento completo)
        const ops = libraryNodes.map((n) => ({ replaceOne: { filter: { _id: n._id }, replacement: n, upsert: true } }));
        for (let i = 0; i < ops.length; i += config.importChunk) {
          await db.collection('libraryNodes').bulkWrite(ops.slice(i, i + config.importChunk), { ordered: false });
        }

        const guardados = await db.collection('libraryNodes').countDocuments({ 'root.id': lib._id });
        console.log(`  ${guardados === libraryNodes.length ? '✅' : '⚠️'} En el archivo: ${libraryNodes.length} | en Mongo: ${guardados}`);
      } catch (err) {
        console.error(`  Error al procesar ${archivo}:`, err instanceof Error ? err.message : String(err));
      }
    }
    console.log('\n¡Importación finalizada!');
  });
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
