// Explora nodos de tu Mongo local para aprender cómo están guardados (solo lectura).
//   node diagnostico/explorar.js "Race Ability Scores"          → subárbol del primer nodo cuyo nombre contiene ese texto
//   node diagnostico/explorar.js Dwarf --lib=<idLibreria>       → busca solo en esa librería
//   node diagnostico/explorar.js --id=<idNodo> --prof=4         → subárbol de un nodo concreto, 4 niveles
//   node diagnostico/explorar.js "+1 Strength" --json           → JSON crudo (sin icon ni cache), para copiarlo como plantilla
const { conMongo } = require('../lib/mongo');
const { construirArbol, construirArbolWeb, lineasArbol } = require('../lib/arbol');
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');

const ayuda = () => t('explorar.ayuda');

function leerArgs(argv) {
  const a = { texto: null, id: null, lib: null, n: 1, prof: 3, json: false, ids: false, ayuda: false };
  for (const raw of argv.slice(2)) {
    if (raw === '--json') a.json = true;
    else if (raw === '--ids') a.ids = true;
    else if (raw === '-h' || raw === '--ayuda' || raw === '--help') a.ayuda = true;
    else if (raw.startsWith('--id=')) a.id = raw.slice(5);
    else if (raw.startsWith('--lib=')) a.lib = raw.slice(6);
    else if (raw.startsWith('--lang=')) continue; // lo procesa lib/cli-lang.js
    else if (raw.startsWith('--n=')) a.n = Math.max(1, Number(raw.slice(4)) || 1);
    else if (raw.startsWith('--prof=')) a.prof = Math.max(0, Number(raw.slice(7)) || 0);
    else if (raw.startsWith('-')) throw new Error(t('explorar.opcionDesconocida', raw));
    else a.texto = raw;
  }
  return a;
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sinPesados = { projection: { icon: 0, cache: 0 } };

async function main() {
  const args = leerArgs(process.argv);
  if (args.ayuda || (!args.texto && !args.id)) { console.log(ayuda()); return; }

  await conMongo(async (db) => {
    const nodos = db.collection('libraryNodes');
    let elegido;

    if (args.id) {
      elegido = await nodos.findOne({ _id: args.id }, sinPesados);
      if (!elegido) { console.error(t('explorar.noExisteNodo', args.id)); process.exitCode = 1; return; }
    } else {
      const filtro = { name: { $regex: escapar(args.texto), $options: 'i' } };
      if (args.lib) filtro.$or = [{ 'root.id': args.lib }, { 'ancestors.0.id': args.lib }]; // esquema de develop | de la web
      const coincidencias = await nodos.find(filtro, sinPesados).limit(25).toArray();
      if (!coincidencias.length) { console.log(t('explorar.sinCoincidencias', args.texto)); return; }

      const libDe = (c) => c.root?.id ?? c.ancestors?.[0]?.id;
      const libs = new Map((await db.collection('libraries').find({ _id: { $in: [...new Set(coincidencias.map(libDe))] } }, { projection: { name: 1 } }).toArray()).map((l) => [l._id, l.name]));
      console.log(t('explorar.nCoincidencias', coincidencias.length, coincidencias.length === 25 ? '+' : ''));
      coincidencias.forEach((c, i) => console.log(t('explorar.filaCoincidencia', i + 1, c.type, JSON.stringify(c.name), c._id, libs.get(libDe(c)) ?? libDe(c))));
      elegido = coincidencias[Math.min(args.n, coincidencias.length) - 1];
      console.log(t('explorar.mostrando', Math.min(args.n, coincidencias.length)));
    }

    // Subárbol según el esquema del nodo: develop (root/left/right) o web (ancestors/parent/order)
    const esWeb = !elegido.root && Array.isArray(elegido.ancestors);
    const subarbol = esWeb
      ? await nodos.find({ $or: [{ _id: elegido._id }, { 'ancestors.id': elegido._id }] }, sinPesados).sort({ order: 1 }).toArray()
      : await nodos.find({ 'root.id': elegido.root.id, left: { $gte: elegido.left }, right: { $lte: elegido.right } }, sinPesados).sort({ left: 1 }).toArray();

    if (args.json) {
      console.log(JSON.stringify(subarbol, null, 2));
    } else {
      const arbol = esWeb ? construirArbolWeb(subarbol) : construirArbol(subarbol);
      console.log(lineasArbol(arbol, { prof: args.prof, ids: args.ids }).join('\n'));
      console.log(t('explorar.totalNodos', subarbol.length, esWeb ? t('explorar.esquemaWeb') : t('explorar.esquemaDevelop')));
    }
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { leerArgs };
