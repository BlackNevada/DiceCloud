// Muestra cómo quedó el árbol de propiedades de un personaje en tu base local (solo lectura).
//   node diagnostico/mongo/personaje.js                      → lista tus personajes
//   node diagnostico/mongo/personaje.js --id=<idPersonaje>   → árbol (por defecto 3 niveles)
//   node diagnostico/mongo/personaje.js --id=<id> --prof=5
const { conMongo } = require('../../lib/mongo');
require('../../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../../lib/i18n');

// Pura: propiedades con left/right → líneas con sangría según el nivel real de anidación
function lineasPersonaje(props, prof = 3) {
  const orden = [...props].sort((a, b) => a.left - b.left);
  const pila = [];
  const lineas = [];
  for (const p of orden) {
    while (pila.length && pila[pila.length - 1].right < p.left) pila.pop();
    const nivel = pila.length;
    if (nivel <= prof) lineas.push(`${'  '.repeat(nivel)}- ${p.type} ${JSON.stringify(p.name ?? '')} [${p.left},${p.right}]${p.removed ? ' (removed)' : ''}`);
    pila.push(p);
  }
  return lineas;
}

// Pura: busca incoherencias en la numeración left/right (números repetidos, rangos invertidos,
// nodos que se salen del rango de su padre)
function validarNumeracion(props) {
  const nombre = (p) => `${p.type} ${JSON.stringify(p.name ?? '')}`;
  const problemas = [];
  const vistos = new Map();
  for (const p of props) {
    if (!(p.left < p.right)) problemas.push(t('diag.pj.leftGeRight', nombre(p), p.left, p.right));
    for (const v of [p.left, p.right]) {
      if (vistos.has(v)) problemas.push(t('diag.pj.numRepetido', v, nombre(vistos.get(v)), nombre(p)));
      else vistos.set(v, p);
    }
  }
  const pila = [];
  for (const p of [...props].sort((a, b) => a.left - b.left)) {
    while (pila.length && pila[pila.length - 1].right < p.left) pila.pop();
    const padre = pila[pila.length - 1];
    if (padre && p.right > padre.right) problemas.push(t('diag.pj.fueraRango', nombre(p), p.left, p.right, nombre(padre), padre.left, padre.right));
    pila.push(p);
  }
  return problemas;
}

async function main() {
  const args = process.argv.slice(2);
  const id = (args.find((a) => a.startsWith('--id=')) ?? '').slice(5);
  const prof = Number((args.find((a) => a.startsWith('--prof=')) ?? '').slice(7)) || 3;

  await conMongo(async (db) => {
    if (!id) {
      const cs = await db.collection('creatures').find({}, { projection: { name: 1, owner: 1 } }).toArray();
      console.log(t('diag.pj.titLista', cs.length));
      cs.forEach((c) => console.log(` - ${c._id} | ${c.name ?? t('diag.pj.sinNombre')}`));
      console.log(t('diag.pj.siguiente'));
      return;
    }
    const props = await db.collection('creatureProperties')
      .find({ $or: [{ 'root.id': id }, { 'ancestors.id': id }] }, { projection: { name: 1, type: 1, left: 1, right: 1, removed: 1, root: 1, ancestors: 1, parent: 1, parentId: 1 } })
      .toArray();
    if (!props.length) { console.log(t('diag.pj.sinPropiedades')); return; }

    const conNested = props.filter((p) => typeof p.left === 'number' && typeof p.right === 'number');
    console.log(t('diag.pj.resumen', props.length, conNested.length, props.filter((p) => p.parentId).length, props.filter((p) => p.removed).length, props.filter((p) => p.ancestors || p.parent).length));
    if (conNested.length !== props.length) {
      console.log(t('diag.pj.sinLeftRight'), Object.keys(props.find((p) => typeof p.left !== 'number')));
    }
    const raices = conNested.filter((p) => !conNested.some((q) => q.left < p.left && p.right < q.right));
    console.log(t('diag.pj.nivelSuperior', raices.length));
    const problemas = validarNumeracion(conNested);
    console.log(problemas.length
      ? t('diag.pj.problemas', problemas.length, problemas.slice(0, 8).map((x) => `   - ${x}`).join('\n'), problemas.length > 8 ? t('diag.pj.masProblemas') : '')
      : t('diag.pj.numeracionOk'));
    console.log(lineasPersonaje(conNested, prof).join('\n'));
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { lineasPersonaje, validarNumeracion };
