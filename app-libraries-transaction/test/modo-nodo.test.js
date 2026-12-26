const test = require('node:test');
const assert = require('node:assert');
const { exportarLibreriaNodo } = require('../export/modo-nodo');

function coleccionesFalsas(docs = {}) {
  return {
    libraryNodes: {
      findOne: (id) => (id in docs ? docs[id] : null),
    },
  };
}

function peticionesFalsas({ C, errores = new Map(), respuestas = {} } = {}) {
  const pedidas = [];
  return {
    pedidas,
    pedir: async (nombre, args, op = {}) => {
      pedidas.push({ nombre, args });
      const clave = `${nombre}:${args[0]}`;
      if (respuestas[clave] === false) {
        errores.set('timeout', (errores.get('timeout') || 0) + 1);
        return { ok: false, motivo: 'timeout' };
      }
      const valor = op.leer ? op.leer() : null;
      if (valor === null || valor === undefined) {
        errores.set('lista pero sin documento', (errores.get('lista pero sin documento') || 0) + 1);
        return { ok: false, motivo: 'lista pero sin documento' };
      }
      return { ok: true, valor };
    },
  };
}

test('modo-nodo: pide libraryNode por cada id pendiente y guarda los docs', async () => {
  const docs = { n1: { _id: 'n1', name: 'A' }, n2: { _id: 'n2', name: 'B' } };
  const C = coleccionesFalsas(docs);
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const errores = new Map();
  const pet = peticionesFalsas({ C, errores });
  const r = await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, errores, log: () => {}, sleep: async () => {} },
    'lib1', [], ['n1', 'n2'],
  );
  assert.strictEqual(r.avisos.length, 0);
  assert.strictEqual(guardados.length, 2);
  assert.deepStrictEqual(guardados.map((d) => d._id).sort(), ['n1', 'n2']);
  assert.strictEqual(pet.pedidas.length, 2);
  assert.ok(pet.pedidas.every((p) => p.nombre === 'libraryNode'));
});

test('modo-nodo: lista vacía → no pide nada y devuelve sin avisos', async () => {
  const C = coleccionesFalsas({});
  const pet = peticionesFalsas({ C });
  const sink = { agregar: async () => {}, cerrar: async () => {} };
  const r = await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1', [], [],
  );
  assert.deepStrictEqual(r.avisos, []);
  assert.strictEqual(pet.pedidas.length, 0);
});

test('modo-nodo: si un nodo falla (timeout), no se guarda y se anota el motivo', async () => {
  const docs = { n1: { _id: 'n1' }, n2: { _id: 'n2' } };
  const C = coleccionesFalsas(docs);
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const errores = new Map();
  const pet = peticionesFalsas({ C, errores, respuestas: { 'libraryNode:n2': false } });
  const r = await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, errores, log: () => {}, sleep: async () => {} },
    'lib1', [], ['n1', 'n2'],
  );
  assert.strictEqual(guardados.length, 1);
  assert.strictEqual(guardados[0]._id, 'n1');
  assert.ok(errores.size > 0);
  assert.strictEqual(r.errores, errores);
});

test('modo-nodo: sink.cerrar se llama al final aunque no haya docs', async () => {
  const C = coleccionesFalsas({});
  const pet = peticionesFalsas({ C });
  let cerrado = false;
  const sink = { agregar: async () => {}, cerrar: async () => { cerrado = true; } };
  await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1', [], [],
  );
  assert.strictEqual(cerrado, true);
});

test('modo-nodo: progreso se llama al terminar todos los ids', async () => {
  const docs = { n1: { _id: 'n1' }, n2: { _id: 'n2' }, n3: { _id: 'n3' } };
  const C = coleccionesFalsas(docs);
  const pet = peticionesFalsas({ C });
  const progreso = [];
  const sink = { agregar: async () => {}, cerrar: async () => {} };
  await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {}, progreso: (n, t) => progreso.push([n, t]) },
    'lib1', [], ['n1', 'n2', 'n3'],
  );
  assert.deepStrictEqual(progreso, [[3, 3]]);
});

test('modo-nodo: ignora raicesPendientes (solo usa idsPendientes)', async () => {
  const docs = { n1: { _id: 'n1' } };
  const C = coleccionesFalsas(docs);
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  await exportarLibreriaNodo(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1', [{ _id: 'ignorado' }], ['n1'],
  );
  assert.strictEqual(guardados.length, 1);
  assert.deepStrictEqual(pet.pedidas.map((p) => p.args[0]), ['n1']);
});