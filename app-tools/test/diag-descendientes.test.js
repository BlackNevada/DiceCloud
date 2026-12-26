// Diagnóstico de la Fase 4 (diagnostico/esquema/descendientes.js): análisis puro + script de página
// ejecutado contra una página simulada que se comporta de cuatro maneras distintas.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const D = require('../diagnostico/esquema/descendientes');

// L1:  R1 ─ c1 ─ g1 · R1 ─ c2   |   R2 (hoja)   |   R3 ─ c3      → la raíz con hijos más pequeña es R3; la hoja, R2
const ARBOL = [
  { id: 'R1', parent: null }, { id: 'c1', parent: 'R1' }, { id: 'g1', parent: 'c1' }, { id: 'c2', parent: 'R1' },
  { id: 'R2', parent: null }, { id: 'R3', parent: null }, { id: 'c3', parent: 'R3' },
];

// descendant: 'completo' | 'conRaiz' | 'esqueleto' | 'parcial' (trae menos campos que libraryNode)
function pagina({ arbol = ARBOL, descendant = 'completo', nodoAporta = true, esqueletoConResumen = [], libreriaOk = true } = {}) {
  let t = 5000;
  const pend = [];
  const setTimeoutV = (fn, ms) => { pend.push({ fin: t + (ms || 0), fn }); };
  async function correr(p) {
    let listo = false, v, f;
    p.then((x) => { listo = true; v = x; }, (e) => { listo = true; f = e; });
    while (!listo) {
      await new Promise((r) => setImmediate(r));
      if (listo) break;
      pend.sort((a, b) => a.fin - b.fin);
      const q = pend.shift();
      if (q) { t = Math.max(t, q.fin); q.fn(); }
    }
    if (f) throw f;
    return v;
  }
  const porId = Object.fromEntries(arbol.map((n) => [n.id, n]));
  const cadena = (n) => { const a = []; let p = n.parent; while (p) { a.unshift(p); p = porId[p].parent; } return a; };
  const docs = arbol.map((n, i) => ({
    _id: n.id, type: 'folder', name: n.id, order: i,
    parent: { id: n.parent || 'L1', collection: n.parent ? 'libraryNodes' : 'libraries' },
    ancestors: [{ id: 'L1', collection: 'libraries' }, ...cadena(n).map((id) => ({ id, collection: 'libraryNodes' }))],
    ...(esqueletoConResumen.includes(n.id) ? { summary: { text: 'ya venía en el esqueleto' } } : {}),
  }));
  const viaSubarbol = (d) => Object.assign(d, descendant === 'parcial' ? { calculation: '1+1' } : { full: true, calculation: '1+1', extraNode: 'x' });
  const viaNodo = (d) => { if (nodoAporta) Object.assign(d, { full: true, calculation: '1+1', extraNode: 'x' }); };
  const clon = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const filtro = (sel) => (d) => !sel || Object.entries(sel).every(([k, v]) => (k === 'ancestors.id' ? d.ancestors.some((a) => a.id === v) : d[k] === v));
  const coleccion = (arr) => ({
    find: (s) => ({ fetch: () => arr.filter(filtro(s)).map(clon) }),
    findOne: (s) => clon(typeof s === 'string' ? arr.find((d) => d._id === s) : arr.find(filtro(s))),
  });
  const C = { libraries: coleccion(libreriaOk ? [{ _id: 'L1', name: 'Lib' }] : []), libraryNodes: coleccion(docs) };

  const llamadas = [];
  const Meteor = {
    connection: { _mongo_livedata_collections: C },
    subscribe(nombre, ...resto) {
      const args = resto.slice(0, -1);
      const l = { nombre, args, ts: t, paradas: 0 };
      llamadas.push(l);
      return {
        ready() {
          if (l.paradas) return false;
          if (nombre === 'libraryNode') { const d = docs.find((x) => x._id === args[0]); if (d) viaNodo(d); }
          if (nombre === 'descendantLibraryNodes' && descendant !== 'esqueleto') {
            docs.filter((d) => d.ancestors.some((a) => a.id === args[0])).forEach(viaSubarbol);
            if (descendant === 'conRaiz') viaSubarbol(docs.find((d) => d._id === args[0]));
          }
          return true;
        },
        // Como Meteor: al detener, los campos publicados por esta suscripción desaparecen del minimongo
        stop() {
          l.paradas++;
          if (nombre === 'libraryNode') { const d = docs.find((x) => x._id === args[0]); if (d) { delete d.full; delete d.calculation; delete d.extraNode; } }
          if (nombre === 'descendantLibraryNodes') docs.filter((d) => d.ancestors.some((a) => a.id === args[0]) || d._id === args[0]).forEach((d) => { delete d.full; delete d.calculation; delete d.extraNode; });
        },
      };
    },
  };
  const reg = { reqlog: [], ritmo: [] };
  const window = {
    __dc_reqlog: async (lote) => { reg.reqlog.push(...(Array.isArray(lote) ? lote : [lote])); },
    __dc_ritmo: async (e) => { reg.ritmo.push(e); },
  };
  const ctx = vm.createContext({ window, Meteor, performance: { now: () => t }, setTimeout: setTimeoutV, console: { log() {}, warn() {}, error() {} } });
  vm.runInContext(`(() => { ${D.construirScript()}\n})()`, ctx); // misma inyección que sesion.inyectar()
  const base = {
    libId: 'L1', raiz: null, nodo: null, runId: 'diag', logPeticiones: true,
    ritmo: { intervaloMinMs: 1000, intervaloInicialMs: 1100, jitterMaxMs: 0 }, ritmoEstado: {},
    nodeTimeoutMs: 20000, maxReintentos: 2, maxEsperasLimite: 60, listWaitMs: 30000, subarbolTimeoutMs: 60000,
  };
  return { run: (o) => correr(window.__dcDiagDescendientes({ ...base, ...o })), llamadas, reg };
}
const huecos = (xs) => xs.slice(1).map((x, i) => x - xs[i]);

// ---------- Script de página + análisis ----------
test('servidor COMPLETO (el subárbol no incluye la raíz): veredicto completo, e incluyeRaiz = no', async () => {
  const p = pagina({ descendant: 'completo' });
  const { raw } = await p.run({});
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'completo');
  assert.equal(a.incluyeRaiz, false);
  assert.equal(a.equivalencia.igual, true);
  assert.equal(a.subarbol.enriquecidos, 1); // R3 tiene un solo descendiente: c3
  assert.deepEqual(a.elegidos, { raiz: 'R3', hoja: 'R2', muestra: 'c3', hijosDeRaiz: 1 });
});

test('hace las 7 peticiones esperadas, a ≥ 1000 ms, todas registradas, y detiene cada suscripción', async () => {
  const p = pagina();
  await p.run({});
  assert.deepEqual(p.llamadas.map((l) => `${l.nombre}:${l.args[0]}`), [
    'library:L1', 'libraryNodes:L1', 'descendantLibraryNodes:R3', 'libraryNode:R3', 'libraryNode:c3', 'descendantLibraryNodes:R2', 'libraryNode:R2',
  ]);
  assert.ok(huecos(p.llamadas.map((l) => l.ts)).every((h) => h >= 1000), `huecos: ${huecos(p.llamadas.map((l) => l.ts))}`);
  assert.ok(p.llamadas.every((l) => l.paradas === 1), 'todas detenidas exactamente una vez');
  assert.equal(p.reg.reqlog.filter((e) => e.tipo === 'sub').length, 7);
  assert.ok(p.reg.reqlog.every((e) => e.runId === 'diag'));
  assert.ok(p.reg.ritmo.length >= 1, 'guarda el estado del ritmo');
});

test('servidor que INCLUYE la raíz en el subárbol: incluyeRaiz = sí', async () => {
  const { raw } = await pagina({ descendant: 'conRaiz' }).run({});
  const a = D.analizar(raw);
  assert.equal(a.incluyeRaiz, true);
  assert.equal(a.veredicto, 'completo');
  assert.ok(a.equivalenciaRaiz && a.equivalenciaRaiz.igual);
});

test('servidor que solo da ESQUELETO: veredicto esqueleto → usar --modo=nodo', async () => {
  const { raw } = await pagina({ descendant: 'esqueleto' }).run({});
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'esqueleto');
  assert.equal(a.incluyeRaiz, null, 'sin detalle en ninguna parte no se puede saber');
  assert.match(a.recomendacion.join('\n'), /--modo=nodo/);
});

test('servidor PARCIAL (el subárbol trae menos que libraryNode): veredicto parcial y dice qué falta', async () => {
  const { raw } = await pagina({ descendant: 'parcial' }).run({});
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'parcial');
  assert.deepEqual(a.equivalencia.soloEnLibraryNode.sort(), ['extraNode', 'full']);
  assert.match(a.recomendacion.join('\n'), /guardarían nodos incompletos/);
});

test('si ni el subárbol ni libraryNode añaden nada, el diagnóstico es inconcluso (no culpa al subárbol)', async () => {
  const { raw } = await pagina({ descendant: 'esqueleto', nodoAporta: false }).run({});
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'inconcluso');
  assert.equal(a.motivo, 'ni-libraryNode-aporta');
});

test('un esqueleto que ya trae "summary" no confunde el análisis, y se avisa en las notas', async () => {
  const { raw } = await pagina({ descendant: 'completo', esqueletoConResumen: ['c3', 'R2'] }).run({});
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'completo');
  assert.equal(a.esqueleto.conTexto, 2);
  assert.match(a.notas.join('\n'), /falsos positivos/);
});

test('--raiz y --nodo eligen la muestra a mano', async () => {
  const p = pagina();
  const { raw } = await p.run({ raiz: 'R1', nodo: 'g1' });
  const a = D.analizar(raw);
  assert.deepEqual(a.elegidos, { raiz: 'R1', hoja: 'R2', muestra: 'g1', hijosDeRaiz: 3 });
  assert.ok(p.llamadas.some((l) => l.nombre === 'descendantLibraryNodes' && l.args[0] === 'R1'));
  assert.equal(a.subarbol.descendientes, 3);
  assert.equal(a.equivalencia.nodo, 'g1');
});

test('librería sin ninguna raíz con hijos: inconcluso, y el único subárbol que se pide es el de la hoja', async () => {
  const plana = [{ id: 'A', parent: null }, { id: 'B', parent: null }];
  const p = pagina({ arbol: plana });
  const { raw } = await p.run({});
  assert.deepEqual(p.llamadas.filter((l) => l.nombre === 'descendantLibraryNodes').map((l) => l.args[0]), ['A']);
  const a = D.analizar(raw);
  assert.equal(a.veredicto, 'inconcluso');
  assert.equal(a.motivo, 'sin-raiz-con-hijos');
  assert.match(a.recomendacion[0], /otra \(--lib=ID\)/);
});

test('errores de la página: librería no disponible, --raiz y --nodo inexistentes', async () => {
  assert.deepEqual(await pagina({ libreriaOk: false }).run({ listWaitMs: 1000 }), { error: 'libreria-no-disponible' });
  assert.deepEqual(await pagina().run({ raiz: 'NOPE' }), { error: 'raiz-no-existe' });
  assert.deepEqual(await pagina().run({ nodo: 'NOPE' }), { error: 'nodo-no-existe' });
});

test('un fallo del subárbol da inconcluso con el motivo, sin lanzar excepción', () => {
  const a = D.analizar({
    libId: 'L', libreria: 'X', nodos: 3, esqueleto: { raices: 1, hojas: 0, conTexto: 0, claves: { _id: 3 } },
    elegidos: { raiz: 'R', hoja: null, muestra: 'h', hijosDeRaiz: 2 },
    pasos: { subarbolRaiz: { ok: false, motivo: 'timeout', antes: {} } },
  });
  assert.equal(a.veredicto, 'inconcluso');
  assert.equal(a.motivo, 'subarbol-fallo');
  assert.match(a.recomendacion[0], /timeout/);
});

// ---------- Piezas puras ----------
test('igualProfundo y diferencias', () => {
  assert.ok(D.igualProfundo({ a: [1, { b: 2 }], c: 'x' }, { c: 'x', a: [1, { b: 2 }] }), 'el orden de claves no importa');
  assert.ok(!D.igualProfundo({ a: [1, 2] }, { a: [1, 3] }));
  assert.ok(!D.igualProfundo({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(!D.igualProfundo([1], { 0: 1 }), 'arreglo ≠ objeto');
  assert.deepEqual(D.diferencias({ a: 1, b: 2, c: 3 }, { a: 1, b: 9, d: 4 }), { soloEnA: ['c'], soloEnB: ['d'], distintos: ['b'] });
});

test('formatoTexto resume el veredicto y la recomendación', async () => {
  const { raw } = await pagina().run({});
  const txt = D.formatoTexto(D.analizar(raw));
  assert.match(txt, /Veredicto: ✅ COMPLETO/);
  assert.match(txt, /¿incluye la propia raíz\?\s+no/);
  assert.match(txt, /Recomendación:/);
});

test('leerArgs: valores por defecto, opciones y opción desconocida', () => {
  const por = D.leerArgs(['node', 'x']);
  assert.equal(por.lib, D.LIB_PRUEBA);
  assert.equal(por.json, false);
  const a = D.leerArgs(['node', 'x', '--lib=ABC', '--raiz=R', '--nodo=N', '--json', '--lang=en']);
  assert.deepEqual([a.lib, a.raiz, a.nodo, a.json], ['ABC', 'R', 'N', true]);
  assert.ok(D.leerArgs(['node', 'x', '-h']).ayuda);
  assert.throws(() => D.leerArgs(['node', 'x', '--bogus']), /desconocida/);
});

test('el script de página solo pide por peticiones.pedir (sin Meteor.subscribe directo ni require) y el módulo se importa sin efectos', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'diagnostico', 'esquema', 'descendientes-pagina.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /Meteor\.subscribe\s*\(/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.ok(Object.keys(D).length >= 6);
});

test('si el exportador no está al día (faltan funciones de modo-subarbol), avisa en vez de romper', async () => {
  const solo = fs.readFileSync(path.join(__dirname, '..', 'diagnostico', 'esquema', 'descendientes-pagina.js'), 'utf8');
  const ctx = vm.createContext({ window: {}, Meteor: { connection: { _mongo_livedata_collections: {} } }, performance: { now: () => 0 }, setTimeout, console });
  vm.runInContext(`(() => { ${solo}\n})()`, ctx);
  assert.deepEqual(await ctx.window.__dcDiagDescendientes({ libId: 'L' }), { error: 'faltan-modulos' });
});
