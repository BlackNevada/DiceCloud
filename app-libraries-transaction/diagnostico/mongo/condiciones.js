// ¿Por qué un relleno (p. ej. un hechizo) aparece como "no cumple requisitos"? Cada relleno puede traer una
// condición (slotFillerCondition) que se evalúa con las variables del personaje. Si la variable que pide no existe
// o vale falso, el relleno sale en naranja con su nota. Este script (solo lectura) lista las condiciones que usan
// unas librerías y comprueba, variable por variable, si tu personaje las tiene definidas.
//   node diagnostico/mongo/condiciones.js --lib=<idLibreria>[,id] [--personaje=<idPersonaje>] [--top=15]
//   node diagnostico/mongo/condiciones.js --personaje=<id> --vars      → variables del personaje que parecen de fuentes/reglas
const { conMongo } = require('../../lib/mongo');
require('../../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../../lib/i18n');

const RESERVADAS = new Set(['true', 'false', 'null', 'undefined', 'min', 'max', 'floor', 'ceil', 'round', 'abs', 'if', 'and', 'or', 'not']);

// Pura: nombres de variable que aparecen en una expresión
function identificadores(expr) {
  const sinTextos = String(expr ?? '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, ' ');
  const ids = sinTextos.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  return [...new Set(ids.filter((i) => !RESERVADAS.has(i.toLowerCase())))];
}

const textoCondicion = (c) => (typeof c === 'string' ? c : c?.calculation ?? '');

// Pura: agrupa nodos por (condición, nota) con conteo y ejemplos
function agrupar(nodes) {
  const grupos = new Map();
  for (const n of nodes) {
    const expr = textoCondicion(n.slotFillerCondition).trim();
    if (!expr) continue;
    const nota = textoCondicion(n.slotFillerConditionNote).trim();
    const clave = `${expr}\u0000${nota}`;
    const g = grupos.get(clave) ?? { expr, nota, n: 0, ejemplos: [] };
    g.n++;
    if (g.ejemplos.length < 2) g.ejemplos.push(n.name ?? n._id);
    grupos.set(clave, g);
  }
  return [...grupos.values()].sort((a, b) => b.n - a.n);
}

// Variables del personaje: colección creatureVariables (versión nueva) o campo `variables` del personaje (versión antigua)
async function variablesDe(db, id) {
  const nueva = await db.collection('creatureVariables').findOne({ $or: [{ _id: id }, { creatureId: id }] });
  if (nueva) return { origen: 'creatureVariables', vars: nueva };
  const c = await db.collection('creatures').findOne({ _id: id });
  if (c?.variables) return { origen: 'creatures.variables', vars: c.variables };
  return { origen: null, vars: null, existeCreature: Boolean(c) };
}

const resumen = (v) => JSON.stringify(v).replace(/\s+/g, ' ').slice(0, 90);

async function analizar(db, { libs, personaje, top = 15, soloVars = false }) {
  let vars = null;
  if (personaje) {
    const r = await variablesDe(db, personaje);
    if (!r.vars) {
      console.log(t('diag.cond.sinVariables', personaje, r.existeCreature === false ? t('diag.cond.idIncorrecto') : t('diag.cond.sinVarsCalculadas')));
    } else {
      vars = r.vars;
      console.log(t('diag.cond.variablesPersonaje', r.origen, Object.keys(vars).length));
    }
  }

  if (soloVars) {
    if (!vars) return;
    const interesantes = Object.keys(vars).filter((k) => /show|source|phb|2014|2024|ruleset|installed|version|status|mark/i.test(k)).sort();
    console.log(t('diag.cond.varsReglas', interesantes.length));
    interesantes.forEach((k) => console.log(`  ${k} = ${resumen(vars[k])}`));
    return;
  }

  const nodos = await db.collection('libraryNodes')
    .find({ slotFillerCondition: { $exists: true, $nin: ['', null] }, $or: [{ 'root.id': { $in: libs } }, { 'ancestors.0.id': { $in: libs } }] },
      { projection: { name: 1, type: 1, slotFillerCondition: 1, slotFillerConditionNote: 1 } }).toArray();
  const grupos = agrupar(nodos);
  console.log(t('diag.cond.resumenCondiciones', nodos.length, grupos.length, libs.join(', ')));

  for (const g of grupos.slice(0, top)) {
    console.log(`${String(g.n).padStart(5)} × ${g.expr}${g.nota ? t('diag.cond.nota', g.nota) : ''}${t('diag.cond.ejemplos', g.ejemplos.map((e) => JSON.stringify(e)).join(', '))}`);
    if (vars) {
      for (const id of identificadores(g.expr)) {
        const def = Object.prototype.hasOwnProperty.call(vars, id);
        console.log(`          ${def ? '✅' : '❌'} ${id} ${def ? `= ${resumen(vars[id])}` : t('diag.cond.noDefinida')}`);
      }
    }
  }
  if (grupos.length > top) console.log(t('diag.cond.masCondiciones', grupos.length - top));
}

if (require.main === module) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? '').slice(k.length + 3);
  const libs = arg('lib').split(',').filter(Boolean);
  const personaje = arg('personaje') || null;
  const soloVars = process.argv.includes('--vars');
  if (!soloVars && !libs.length) {
    console.log(t('diag.cond.uso'));
    process.exit(1);
  }
  conMongo((db) => analizar(db, { libs, personaje, top: Number(arg('top')) || 15, soloVars }))
    .catch((err) => { console.error(t('common.error', err instanceof Error ? err.message : String(err))); process.exit(1); });
}

module.exports = { identificadores, agrupar, analizar };
