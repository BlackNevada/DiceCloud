// Mide cuántas referencias (nodos "reference") de una librería apuntan a nodos que EXISTEN en tu base local.
// Una referencia cuyo destino no existe no puede rellenar una ranura: al aceptar, no se inserta nada.
//   node diagnostico/mongo/referencias.js                       → el SRD
//   LIB_ID=<id> node diagnostico/mongo/referencias.js
//   node diagnostico/mongo/referencias.js --nombre=Dwarf        → detalle de las referencias cuyo nombre contenga ese texto
const { srd } = require('../../config');
const { conMongo } = require('../../lib/mongo');
require('../../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../../lib/i18n');

const LIB_ID = process.env.LIB_ID || srd;

// Pura (se puede probar sin Mongo): refs = nodos reference; existentes = Set de _id presentes en la base
function analizar(refs, existentes) {
  const r = { total: refs.length, sinRef: 0, resueltas: 0, faltan: 0, porLibreria: new Map(), ejemplos: [] };
  for (const n of refs) {
    const id = n.ref?.id;
    if (!id) { r.sinRef++; continue; }
    if (existentes.has(id)) { r.resueltas++; continue; }
    r.faltan++;
    const lib = n.cache?.library;
    const clave = lib?.id ?? `(sin id) ${lib?.name ?? 'librería desconocida'}`;
    const e = r.porLibreria.get(clave) ?? { id: lib?.id ?? null, nombre: lib?.name ?? '(desconocida)', n: 0 };
    e.n++;
    r.porLibreria.set(clave, e);
    if (r.ejemplos.length < 6) r.ejemplos.push(n.cache?.node?.name ?? n.name ?? n._id);
  }
  return r;
}

async function main() {
  const filtroNombre = (process.argv.find((a) => a.startsWith('--nombre=')) ?? '').slice(9);

  await conMongo(async (db) => {
    const nodos = db.collection('libraryNodes');
    const refs = await nodos.find({ 'root.id': LIB_ID, type: 'reference' }, { projection: { name: 1, ref: 1, cache: 1 } }).toArray();
    if (!refs.length) { console.log(t('diag.ref.sinReferencias', LIB_ID)); return; }

    const ids = [...new Set(refs.map((n) => n.ref?.id).filter(Boolean))];
    const existentes = new Set();
    for (let i = 0; i < ids.length; i += 1000) {
      (await nodos.find({ _id: { $in: ids.slice(i, i + 1000) } }, { projection: { _id: 1 } }).toArray()).forEach((n) => existentes.add(n._id));
    }

    const r = analizar(refs, existentes);
    console.log(t('diag.ref.titulo', LIB_ID, r.total));
    console.log(t('diag.ref.conDestino', r.resueltas));
    console.log(t('diag.ref.destinoAusente', r.faltan));
    if (r.sinRef) console.log(t('diag.ref.sinCampoRef', r.sinRef));

    if (r.faltan) {
      console.log(t('diag.ref.titAusentes'));
      const filas = [...r.porLibreria.values()].sort((a, b) => b.n - a.n);
      for (const f of filas) {
        const lib = f.id ? await db.collection('libraries').findOne({ _id: f.id }, { projection: { name: 1 } }) : null;
        const nodosLib = f.id ? await nodos.countDocuments({ 'root.id': f.id }) : 0;
        console.log(t('diag.ref.filaAusente', String(f.n).padStart(5), f.nombre, f.id ?? t('common.sinId'), lib ? t('common.si') : t('common.noMayus'), nodosLib));
      }
      console.log(t('diag.ref.ejemplos', r.ejemplos.map((e) => JSON.stringify(e)).join(', ')));
    }

    if (filtroNombre) {
      console.log(t('diag.ref.filtroNombre', filtroNombre));
      const re = new RegExp(filtroNombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      for (const n of refs.filter((x) => re.test(x.cache?.node?.name ?? x.name ?? ''))) {
        console.log(t('diag.ref.filaNombre', JSON.stringify(n.cache?.node?.name ?? n.name), n.ref?.id ?? t('diag.ref.sinRef'), existentes.has(n.ref?.id) ? t('diag.ref.existe') : t('diag.ref.ausente'), n.cache?.library?.name));
      }
    }
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { analizar };
