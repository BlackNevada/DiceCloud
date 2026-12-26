// Añade `parentId` a los nodos de librería YA importados, calculándolo a partir de left/right.
// Los nodos importados con versiones anteriores del convertidor no lo traían.
//   node mantenimiento/reparar-parentid.js                  → vista previa (todas las librerías)
//   node mantenimiento/reparar-parentid.js --ids=A,B        → vista previa de esas librerías
//   node mantenimiento/reparar-parentid.js -y               → aplica los cambios
// Antes de aplicar se guarda un respaldo de los parentId actuales en data/respaldo/.
const path = require('path');
const config = require('../config');
const { escribirJson } = require('../lib/fsx');
const { conMongo } = require('../lib/mongo');
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');

// Pura: nodos con left/right → Map _id → _id del padre (null en los de primer nivel)
function calcularParentIds(nodes) {
  const resultado = new Map();
  const pila = [];
  for (const n of [...nodes].sort((a, b) => a.left - b.left)) {
    while (pila.length && pila[pila.length - 1].right < n.left) pila.pop();
    resultado.set(n._id, pila.length ? pila[pila.length - 1]._id : null);
    pila.push(n);
  }
  return resultado;
}

async function main() {
  const args = process.argv.slice(2);
  const confirmar = args.includes('-y') || args.includes('--confirmar');
  const ids = (args.find((a) => a.startsWith('--ids=')) ?? '').slice(6).split(',').filter(Boolean);

  if (!/(127\.0\.0\.1|localhost)/.test(config.mongo.url) && process.env.ALLOW_REMOTE !== '1') {
    throw new Error(t('mant.noLocal', config.mongo.url));
  }

  await conMongo(async (db) => {
    const nodos = db.collection('libraryNodes');
    const libs = ids.length ? ids : (await nodos.distinct('root.id')).filter(Boolean);
    const respaldo = {};
    let totalCambios = 0;

    for (const libId of libs) {
      const docs = await nodos.find({ 'root.id': libId }, { projection: { left: 1, right: 1, parentId: 1 } }).toArray();
      if (!docs.length) { console.log(t('mant.parentid.sinNodos', libId)); continue; }
      const calculado = calcularParentIds(docs);

      const ops = [];
      for (const d of docs) {
        const nuevo = calculado.get(d._id);
        if ((d.parentId ?? null) === nuevo) continue;
        respaldo[d._id] = d.parentId ?? null;
        ops.push({ updateOne: { filter: { _id: d._id }, update: nuevo ? { $set: { parentId: nuevo } } : { $unset: { parentId: '' } } } });
      }
      const nombre = (await db.collection('libraries').findOne({ _id: libId }, { projection: { name: 1 } }))?.name ?? libId;
      console.log(t('mant.parentid.linea', String(ops.length).padStart(6), String(docs.length).padStart(6), nombre, libId));
      totalCambios += ops.length;

      if (confirmar && ops.length) {
        if (!Object.keys(respaldo).length) continue;
        for (let i = 0; i < ops.length; i += 1000) await nodos.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
      }
    }

    if (confirmar && totalCambios) {
      const archivo = path.join(config.paths.data, 'respaldo', `parentId_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      escribirJson(archivo, respaldo);
      console.log(t('mant.parentid.actualizados', totalCambios, archivo));
    } else if (!confirmar) {
      console.log(t('mant.parentid.vistaPrevia', totalCambios));
    } else {
      console.log(t('mant.parentid.nadaQueCambiar'));
    }
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { calcularParentIds };
