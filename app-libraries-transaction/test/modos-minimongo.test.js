// Los tres modos contra una página simulada con la semántica REAL de minimongo: el esqueleto ya está en la
// colección antes de pedir nada, 'descendantLibraryNodes' publica los descendientes (no la raíz) y lo que
// publica cada suscripción se MEZCLA con lo que ya había. Los tests unitarios con colecciones falsas no ven
// esto; por eso los errores de la Fase 3 (raíces sin guardar, falsos positivos de detalle) pasaron desapercibidos.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const runExport = require('../export/run-export');
const { analizarEsqueleto, docEnriquecido, leerSubarbol, evaluarSubarbol, exportarLibreriaSubarbol } = require('../export/modo-subarbol');
const { exportarLibreriaHibrido } = require('../export/modo-hibrido');

// L1:  R1 ─ c1 ─ g1 · R1 ─ c2   |   R2 (hoja)   |   R3 ─ c3
const ARBOL = [
  { id: 'R1', parent: null, conTexto: true }, { id: 'c1', parent: 'R1', conTexto: true }, { id: 'g1', parent: 'c1' },
  { id: 'c2', parent: 'R1' }, { id: 'R2', parent: null }, { id: 'R3', parent: null, conTexto: true }, { id: 'c3', parent: 'R3' },
];

// descendant: 'completo' (los descendientes llegan con detalle) | 'conRaiz' (también la raíz) | 'esqueleto' (no añade nada)
function pagina({ arbol = ARBOL, descendant = 'completo', cacheados = [], esqueletoConResumen = [] } = {}) {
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
    ...(esqueletoConResumen.includes(n.id) ? { summary: { text: 'resumen que ya viene en el esqueleto' } } : {}),
  }));
  // Lo que añade una suscripción con detalle (se mezcla en el documento del minimongo)
  const aplicar = (d) => Object.assign(d, { full: true, calculation: '1+1', ...(porId[d._id].conTexto ? { description: { text: `texto ${d._id}` } } : {}) });
  const clon = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const filtro = (sel) => (d) => !sel || Object.entries(sel).every(([k, v]) => (k === 'ancestors.id' ? d.ancestors.some((a) => a.id === v) : d[k] === v));
  const coleccion = (arr) => ({
    find: (s) => ({ fetch: () => arr.filter(filtro(s)).map(clon) }),
    findOne: (s) => clon(typeof s === 'string' ? arr.find((d) => d._id === s) : arr.find(filtro(s))),
  });
  const C = { libraries: coleccion([{ _id: 'L1', name: 'Lib' }]), libraryNodes: coleccion(docs), libraryCollections: coleccion([]) };

  const llamadas = [];
  const Meteor = {
    connection: { _mongo_livedata_collections: C },
    subscribe(nombre, ...resto) {
      const args = resto.slice(0, -1);
      llamadas.push({ nombre, args, ts: t });
      return {
        ready() {
          if (nombre === 'libraryNode') { const d = docs.find((x) => x._id === args[0]); if (d) aplicar(d); }
          if (nombre === 'descendantLibraryNodes' && descendant !== 'esqueleto') {
            docs.filter((d) => d.ancestors.some((a) => a.id === args[0])).forEach(aplicar);
            if (descendant === 'conRaiz') aplicar(docs.find((d) => d._id === args[0]));
          }
          return true;
        },
        stop() {},
      };
    },
  };
  const entregados = new Map(cacheados.map((id) => [id, { _id: id, full: true }]));
  const window = {
    __dc_colecciones: async () => {},
    __dc_cacheados: async () => [...entregados.keys()],
    __dc_esqueleto: async () => [...entregados.keys()],
    __dc_detalles: async (lib, ds) => { for (const d of ds) entregados.set(d._id, d); },
    __dc_finalizar: async () => {
      const sin = arbol.filter((n) => !(entregados.get(n.id) || {}).full).length;
      return { nodos: arbol.length, references: 0, refsSinDestino: 0, sinDetalle: sin, archivo: sin ? null : 'L1.json' };
    },
    __dc_ritmo: async () => {}, __dc_reqlog: async () => {},
  };
  const ctx = vm.createContext({ window, Meteor, performance: { now: () => t }, setTimeout: setTimeoutV, console: { log() {}, warn() {}, error() {} } });
  vm.runInContext(`(() => { ${runExport.construirScript()}\n})()`, ctx); // misma inyección que sesion.inyectar()
  const base = {
    nodeTimeoutMs: 20000, maxReintentos: 2, maxEsperasLimite: 60, listWaitMs: 30000, pauseMs: 1, flushCada: 50, conc: 1, subarbolTimeoutMs: 60000,
    ritmo: { intervaloMinMs: 1000, intervaloInicialMs: 1100, jitterMaxMs: 0 }, ritmoEstado: {}, runId: 'p', logPeticiones: false,
    ids: ['L1'], nombres: [], coleccion: null, todas: false, referenciadas: false, contar: false, guardarColecciones: false,
  };
  const cuenta = () => llamadas.reduce((o, l) => ({ ...o, [l.nombre]: (o[l.nombre] || 0) + 1 }), {});
  return { run: (o) => correr(window.__dcExport({ ...base, ...o })), llamadas, entregados, cuenta };
}

const todosConDetalleReal = (p) => ARBOL.every((n) => (p.entregados.get(n.id) || {}).full === true);
const sinDetalleReal = (p) => [...p.entregados.values()].filter((d) => d.full !== true).map((d) => d._id);

test('subarbol: completa la librería (raíces incluidas) con 1 subárbol por raíz con hijos + 1 libraryNode por raíz', async () => {
  const p = pagina();
  const r = await p.run({ modo: 'subarbol' });
  assert.ok(todosConDetalleReal(p), 'faltan nodos por guardar');
  assert.equal(r.resumen[0].sinDetalle, 0);
  assert.deepEqual(p.cuenta(), { libraries: 1, library: 1, libraryNodes: 1, descendantLibraryNodes: 2, libraryNode: 3 }, 'R2 (hoja) no pide subárbol; ningún descendiente pide libraryNode');
  const pedidos = p.llamadas.filter((l) => l.nombre === 'libraryNode').map((l) => l.args[0]).sort();
  assert.deepEqual(pedidos, ['R1', 'R2', 'R3'], 'libraryNode solo para las raíces');
});

test('subarbol: una raíz hoja ya no aborta el resto de la librería', async () => {
  const p = pagina();
  const r = await p.run({ modo: 'subarbol' });
  assert.ok(!r.resumen[0].avisos.includes('esqueleto'), r.resumen[0].avisos);
  assert.ok((p.entregados.get('c3') || {}).full && (p.entregados.get('R3') || {}).full, 'R3 y c3 (después de la hoja R2) se guardaron');
});

test('subarbol: si el subárbol ya trae la raíz con detalle, no hace falta pedirla', async () => {
  const p = pagina({ descendant: 'conRaiz' });
  await p.run({ modo: 'subarbol' });
  assert.ok(todosConDetalleReal(p));
  assert.deepEqual(p.llamadas.filter((l) => l.nombre === 'libraryNode').map((l) => l.args[0]), ['R2'], 'solo la hoja');
});

test('subarbol: con descendientes que solo traen esqueleto avisa, no cae a libraryNode por descendiente y queda incompleta', async () => {
  const p = pagina({ descendant: 'esqueleto' });
  const r = await p.run({ modo: 'subarbol' });
  assert.match(r.resumen[0].avisos, /esqueleto/);
  assert.equal(p.cuenta().libraryNode, undefined, 'ni una petición libraryNode');
  assert.ok(r.resumen[0].sinDetalle > 0);
  assert.deepEqual(sinDetalleReal(p), [], 'y no se guardó ningún esqueleto como si fuera detalle');
});

test('subarbol: con las raíces en caché y los descendientes pendientes SÍ baja los descendientes', async () => {
  const p = pagina({ cacheados: ['R1', 'R2', 'R3'] });
  const r = await p.run({ modo: 'subarbol' });
  assert.ok(todosConDetalleReal(p));
  assert.equal(r.resumen[0].sinDetalle, 0);
  assert.deepEqual(p.cuenta(), { libraries: 1, library: 1, libraryNodes: 1, descendantLibraryNodes: 2 }, 'sin libraryNode: las raíces ya estaban');
});

test('hibrido: completa la librería; las raíces salen por libraryNode, los descendientes por subárbol', async () => {
  const p = pagina();
  const r = await p.run({ modo: 'hibrido' });
  assert.ok(todosConDetalleReal(p));
  assert.equal(r.resumen[0].sinDetalle, 0);
  assert.deepEqual(p.cuenta(), { libraries: 1, library: 1, libraryNodes: 1, descendantLibraryNodes: 2, libraryNode: 3 });
  assert.doesNotMatch(r.resumen[0].avisos, /esqueleto/, 'que la raíz no venga en el subárbol no es "esqueleto"');
});

test('hibrido: un subárbol cuyos nodos no tienen texto (solo cálculos) NO se toma por esqueleto', async () => {
  const p = pagina();
  await p.run({ modo: 'hibrido' });
  const pedidos = p.llamadas.filter((l) => l.nombre === 'libraryNode').map((l) => l.args[0]);
  assert.ok(!pedidos.includes('c3'), 'c3 no tiene texto pero sí detalle: no debe pedirse aparte');
});

test('hibrido: descendantLibraryNodes que solo da esqueleto → todo por libraryNode', async () => {
  const p = pagina({ descendant: 'esqueleto' });
  const r = await p.run({ modo: 'hibrido' });
  assert.ok(todosConDetalleReal(p));
  assert.equal(p.cuenta().libraryNode, 7);
  assert.match(r.resumen[0].avisos, /esqueleto/);
});

test('hibrido: un esqueleto que ya trae "summary" NO se guarda como si fuera detalle (falso positivo)', async () => {
  const p = pagina({ descendant: 'esqueleto', esqueletoConResumen: ['c1', 'g1', 'c2'] });
  await p.run({ modo: 'hibrido' });
  assert.deepEqual(sinDetalleReal(p), [], `se guardaron como detalle: ${sinDetalleReal(p)}`);
  assert.ok(todosConDetalleReal(p));
});

test('nodo: sigue siendo 1 libraryNode por nodo pendiente', async () => {
  const p = pagina();
  await p.run({ modo: 'nodo' });
  assert.ok(todosConDetalleReal(p));
  assert.deepEqual(p.cuenta(), { libraries: 1, library: 1, libraryNodes: 1, libraryNode: 7 });
});

test('el timeout del subárbol se pasa a peticiones.pedir (no el de un nodo)', async () => {
  const op = [];
  const peticiones = { pedir: async (nombre, args, o) => { op.push({ nombre, timeoutMs: o.timeoutMs }); return { ok: true, valor: [] }; } };
  const estructura = analizarEsqueleto([
    { _id: 'R', parent: { id: 'L' }, ancestors: [{ id: 'L' }] }, { _id: 'h', parent: { id: 'R' }, ancestors: [{ id: 'L' }, { id: 'R' }] },
  ], 'L');
  const sink = { agregar: async () => {}, cerrar: async () => {} };
  await exportarLibreriaHibrido({ peticiones, C: { libraryNodes: { find: () => ({ fetch: () => [] }) } }, sink, estructura, timeoutSubarbolMs: 60000 }, 'L', ['R'], ['R', 'h']);
  assert.equal(op.find((x) => x.nombre === 'descendantLibraryNodes').timeoutMs, 60000);
  assert.equal(op.find((x) => x.nombre === 'libraryNode').timeoutMs, undefined, 'el nodo usa el timeout por defecto');
});

test('progreso del híbrido avanza 1/N, 2/N… (antes repetía siempre 1/N)', async () => {
  const llamadas = [];
  const peticiones = { pedir: async () => ({ ok: true, valor: [] }) };
  const sink = { agregar: async () => {}, cerrar: async () => {} };
  await exportarLibreriaHibrido(
    { peticiones, C: { libraryNodes: { find: () => ({ fetch: () => [] }), findOne: () => null } }, sink, progreso: (n, t) => llamadas.push([n, t]) },
    'L', ['a', 'b', 'c'], [],
  );
  assert.deepEqual(llamadas, [[1, 3], [2, 3], [3, 3]]);
});

test('analizarEsqueleto: raíces, descendientes por raíz y claves de cada nodo', () => {
  const esq = [
    { _id: 'h', parent: { id: 'R' }, ancestors: [{ id: 'L' }, { id: 'R' }], x: 1 },        // aparece ANTES que su raíz
    { _id: 'R', parent: { id: 'L' }, ancestors: [{ id: 'L' }] },
    { _id: 'g', parent: { id: 'h' }, ancestors: [{ id: 'L' }, { id: 'R' }, { id: 'h' }] },
    { _id: 'S', parent: { id: 'L' }, ancestors: [{ id: 'L' }] },
  ];
  const e = analizarEsqueleto(esq, 'L');
  assert.deepEqual(e.raices.sort(), ['R', 'S']);
  assert.deepEqual(e.descendientes.get('R').sort(), ['g', 'h']);
  assert.deepEqual(e.descendientes.get('S'), []);
  assert.ok(e.claves.get('h').has('x'));
});

test('docEnriquecido: compara con las claves del esqueleto, no con campos de texto', () => {
  const claves = new Map([['a', new Set(['_id', 'name', 'summary'])]]);
  assert.equal(docEnriquecido({ _id: 'a', name: 'n', summary: { text: 'ya estaba' } }, claves), false, 'el summary venía en el esqueleto');
  assert.equal(docEnriquecido({ _id: 'a', name: 'n', summary: {}, calculation: 'x' }, claves), true, 'clave nueva = detalle, aunque no sea texto');
  assert.equal(docEnriquecido({ _id: 'zzz', description: { text: 'x' } }, claves), true, 'sin instantánea de ese nodo: heurística de texto');
  assert.equal(docEnriquecido({ _id: 'zzz', name: 'solo esqueleto' }, claves), false);
  assert.equal(docEnriquecido(null, claves), false);
});

test('leerSubarbol: la raíz va primero y sin duplicados; funciona sin findOne', () => {
  const todos = [{ _id: 'R', k: 1 }, { _id: 'h', k: 2 }];
  const C = { libraryNodes: { find: () => ({ fetch: () => [{ _id: 'R', k: 1 }, { _id: 'h' }] }), findOne: (id) => todos.find((d) => d._id === id) } };
  assert.deepEqual(leerSubarbol(C, 'R').map((d) => d._id), ['R', 'h']);
  const sinFindOne = { libraryNodes: { find: () => ({ fetch: () => [{ _id: 'h' }] }) } };
  assert.deepEqual(leerSubarbol(sinFindOne, 'R').map((d) => d._id), ['h']);
});

test('evaluarSubarbol: no cuenta la raíz y distingue hoja (0 descendientes) de esqueleto', () => {
  const claves = new Map([['R', new Set(['_id'])], ['h', new Set(['_id'])]]);
  assert.deepEqual(evaluarSubarbol([{ _id: 'R', extra: 1 }], 'R', claves), { descendientes: 0, conDetalle: false });
  assert.deepEqual(evaluarSubarbol([{ _id: 'R' }, { _id: 'h' }], 'R', claves), { descendientes: 1, conDetalle: false });
  assert.deepEqual(evaluarSubarbol([{ _id: 'R' }, { _id: 'h', extra: 1 }], 'R', claves), { descendientes: 1, conDetalle: true });
});

test('subarbol con estructura conocida: una raíz hoja no pide subárbol', async () => {
  const pedidas = [];
  const peticiones = { pedir: async (nombre, args) => { pedidas.push(`${nombre}:${args[0]}`); return { ok: true, valor: nombre === 'libraryNode' ? { _id: args[0], d: 1 } : [] }; } };
  const estructura = analizarEsqueleto([{ _id: 'H', parent: { id: 'L' }, ancestors: [{ id: 'L' }] }], 'L');
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d._id), cerrar: async () => {} };
  await exportarLibreriaSubarbol({ peticiones, C: { libraryNodes: { find: () => ({ fetch: () => [] }), findOne: () => null } }, sink, estructura }, 'L', ['H'], ['H']);
  assert.deepEqual(pedidas, ['libraryNode:H']);
  assert.deepEqual(guardados, ['H']);
});

test('subarbol SIN estructura conocida: una raíz hoja (subárbol vacío) no aborta; se pide su libraryNode y se sigue con las demás', async () => {
  const pedidas = [];
  const peticiones = {
    pedir: async (nombre, args, op) => {
      pedidas.push(`${nombre}:${args[0]}`);
      if (nombre === 'descendantLibraryNodes') return { ok: true, valor: op.leer() };
      return { ok: true, valor: { _id: args[0], d: 1 } };
    },
  };
  // 'hoja' no tiene descendientes; 'otra' sí (con detalle)
  const subs = { hoja: [], otra: [{ _id: 'otra', x: 1 }, { _id: 'h', description: { text: 'detalle' } }] };
  const C = { libraryNodes: { find: (f) => ({ fetch: () => subs[f['ancestors.id']] || [] }), findOne: () => null } };
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d._id), cerrar: async () => {} };
  const r = await exportarLibreriaSubarbol({ peticiones, C, sink }, 'L', ['hoja', 'otra'], ['hoja', 'otra', 'h']);
  assert.deepEqual(r.avisos, [], 'la hoja no es "esqueleto"');
  assert.ok(pedidas.includes('libraryNode:hoja'), 'se pidió la raíz hoja');
  assert.ok(pedidas.includes('descendantLibraryNodes:otra'), 'y se llegó a la raíz siguiente');
  assert.ok(guardados.includes('hoja') && guardados.includes('h'));
});
