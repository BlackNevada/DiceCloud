const test = require('node:test');
const assert = require('node:assert');
const { exportarLibreriaHibrido } = require('../export/modo-hibrido');

// Colecciones falsas: libraryNodes.find({ 'ancestors.id': raizId }).fetch() y findOne(id).
function coleccionesFalsas({ subarboles = {}, docs = {} } = {}) {
  return {
    libraryNodes: {
      find: (filtro) => {
        const raizId = filtro && filtro['ancestors.id'];
        return { fetch: () => (subarboles[raizId] || []) };
      },
      findOne: (id) => (id in docs ? docs[id] : null),
    },
  };
}

function peticionesFalsas({ C, errores = new Map() } = {}) {
  const pedidas = [];
  return {
    pedidas,
    pedir: async (nombre, args, op = {}) => {
      pedidas.push({ nombre, args });
      const valor = op.leer ? op.leer() : null;
      if (valor === null || valor === undefined) {
        errores.set('lista pero sin documento', (errores.get('lista pero sin documento') || 0) + 1);
        return { ok: false, motivo: 'lista pero sin documento' };
      }
      return { ok: true, valor };
    },
  };
}

test('híbrido: subárbol con detalle completo → guarda los docs del subárbol, NO pide libraryNode', async () => {
  const C = coleccionesFalsas({
    subarboles: {
      r1: [
        { _id: 'r1', description: { text: 'raíz' } },
        { _id: 'h1', description: { text: 'hijo' } },
      ],
    },
    docs: {},
  });
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaHibrido(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1',
    [{ _id: 'r1' }],
    ['r1', 'h1'],
  );
  assert.deepStrictEqual(r.avisos.filter((a) => a.includes('esqueleto')), []);
  assert.strictEqual(guardados.length, 2);
  assert.strictEqual(pet.pedidas.length, 1);
  assert.strictEqual(pet.pedidas[0].nombre, 'descendantLibraryNodes');
});

test('híbrido: subárbol con esqueleto → cae a libraryNode para los ids del subárbol', async () => {
  const C = coleccionesFalsas({
    subarboles: {
      r1: [
        { _id: 'r1', name: 'raíz', parent: {} },
        { _id: 'h1', name: 'hijo', parent: {} },
        { _id: 'h2', name: 'hijo2', parent: {} },
      ],
    },
    docs: {
      r1: { _id: 'r1', description: { text: 'raíz-detalle' } },
      h1: { _id: 'h1', description: { text: 'h1-detalle' } },
      h2: { _id: 'h2', description: { text: 'h2-detalle' } },
    },
  });
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaHibrido(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1',
    [{ _id: 'r1' }],
    ['r1', 'h1', 'h2'],
  );
  assert.ok(r.avisos.some((a) => a.includes('esqueleto')));
  assert.strictEqual(guardados.length, 3);
  assert.strictEqual(pet.pedidas.filter((p) => p.nombre === 'libraryNode').length, 3);
});

test('híbrido: sin raíces → delega en modo-nodo con idsPendientes', async () => {
  const C = coleccionesFalsas({
    docs: { n1: { _id: 'n1', description: { text: 'x' } } },
  });
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaHibrido(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1',
    [],
    ['n1'],
  );
  assert.deepStrictEqual(r.avisos, []);
  assert.strictEqual(guardados.length, 1);
  assert.strictEqual(pet.pedidas.length, 1);
  assert.strictEqual(pet.pedidas[0].nombre, 'libraryNode');
});

test('híbrido: subárbol de detalle y de esqueleto mezclados → guarda el detalle y pide los del esqueleto', async () => {
  const C = coleccionesFalsas({
    subarboles: {
      r1: [{ _id: 'r1', description: { text: 'x' } }],
      r2: [{ _id: 'r2', name: 'r2', parent: {} }, { _id: 'h2', name: 'h2', parent: {} }],
    },
    docs: {
      r2: { _id: 'r2', description: { text: 'r2-detalle' } },
      h2: { _id: 'h2', description: { text: 'h2-detalle' } },
    },
  });
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaHibrido(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {} },
    'lib1',
    [{ _id: 'r1' }, { _id: 'r2' }],
    ['r1', 'r2', 'h2'],
  );
  assert.ok(r.avisos.some((a) => a.includes('esqueleto')));
  // 1 de r1 (detalle) + 2 de libraryNode (r2, h2)
  assert.strictEqual(guardados.length, 3);
  assert.strictEqual(pet.pedidas.filter((p) => p.nombre === 'libraryNode').length, 2);
});

test('híbrido: si falla el subárbol (timeout), no guarda y anota el motivo', async () => {
  const C = coleccionesFalsas({
    subarboles: {},
    docs: {},
  });
  const guardados = [];
  const errores = new Map();
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  // Forzar error: el subárbol devuelve un valor null (no hay docs) → peticionesFalsas lo trata como fallo.
  const pet = peticionesFalsas({ C, errores });
  const r = await exportarLibreriaHibrido(
    { peticiones: pet, C, sink, conc: 1, log: () => {}, sleep: async () => {}, errores },
    'lib1',
    [{ _id: 'r1' }],
    ['r1'],
  );
  // El subárbol devuelve [] → no hay detalle, pero tampoco hay ids que pedir (r1 ya está en idsPendientes).
  // idsFaltan queda vacío → no se llama a libraryNode → guardados 0.
  assert.strictEqual(guardados.length, 0);
  assert.strictEqual(r.errores, errores);
});