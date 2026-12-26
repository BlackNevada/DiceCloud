const test = require('node:test');
const assert = require('node:assert');
const { exportarLibreriaSubarbol, tieneDetalle, subarbolTraeDetalle } = require('../export/modo-subarbol');

// Colecciones falsas: libraryNodes.find({ 'ancestors.id': raizId }).fetch() devuelve docs[raizId] || [].
function coleccionesFalsas(docs = {}) {
  return {
    libraryNodes: {
      find: (filtro) => {
        const raizId = filtro && filtro['ancestors.id'];
        return { fetch: () => (docs[raizId] || []) };
      },
    },
  };
}

// Peticiones falsas: pedir(nombre, args, op) devuelve op.leer() o un error controlado.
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

test('tieneDetalle: description/summary/ref cuentan; sin ellos no', () => {
  assert.strictEqual(tieneDetalle({ _id: 'x', description: { text: 'hola' } }), true);
  assert.strictEqual(tieneDetalle({ _id: 'x', summary: { text: 'hola' } }), true);
  assert.strictEqual(tieneDetalle({ _id: 'x', ref: { id: 'y' } }), true);
  assert.strictEqual(tieneDetalle({ _id: 'x', name: 'n', parent: {} }), false);
  assert.strictEqual(tieneDetalle(null), false);
});

test('subarbolTraeDetalle: basta con un doc con detalle', () => {
  assert.strictEqual(subarbolTraeDetalle([{ _id: 'a' }, { _id: 'b', description: { text: 'x' } }]), true);
  assert.strictEqual(subarbolTraeDetalle([{ _id: 'a' }, { _id: 'b' }]), false);
  assert.strictEqual(subarbolTraeDetalle([]), false);
});

test('subarbol con detalle completo: 1 petición por raíz, guarda todos los docs', async () => {
  const docs = {
    r1: [
      { _id: 'r1', description: { text: 'raíz' } },
      { _id: 'h1', description: { text: 'hijo' } },
      { _id: 'h2', ref: { id: 'x' } },
    ],
  };
  const C = coleccionesFalsas(docs);
  const guardados = [];
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaSubarbol(
    { peticiones: pet, C, sink, log: () => {}, sleep: async () => {} },
    'lib1',
    [{ _id: 'r1' }],
  );
  assert.deepStrictEqual(r.avisos, []);
  assert.strictEqual(guardados.length, 3);
  assert.strictEqual(pet.pedidas.length, 1);
  assert.strictEqual(pet.pedidas[0].nombre, 'descendantLibraryNodes');
});

test('subarbol con esqueleto: avisa, NO pide libraryNode, cierra el sink', async () => {
  const docs = {
    r1: [
      { _id: 'r1', name: 'raíz', parent: {} },
      { _id: 'h1', name: 'hijo', parent: {} },
    ],
  };
  const C = coleccionesFalsas(docs);
  const guardados = [];
  let cerrado = false;
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => { cerrado = true; } };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaSubarbol(
    { peticiones: pet, C, sink, log: () => {}, sleep: async () => {} },
    'lib1',
    [{ _id: 'r1' }],
  );
  assert.ok(r.avisos.some((a) => a.includes('subárbol devolvió esqueleto')));
  assert.strictEqual(guardados.length, 0);
  assert.strictEqual(cerrado, true);
  assert.strictEqual(pet.pedidas.length, 1); // solo la del subárbol, ninguna de libraryNode
  assert.ok(pet.pedidas.every((p) => p.nombre === 'descendantLibraryNodes'));
});

test('subarbol sin raíces: no pide nada, cierra el sink', async () => {
  const C = coleccionesFalsas({});
  let cerrado = false;
  const sink = { agregar: async () => {}, cerrar: async () => { cerrado = true; } };
  const pet = peticionesFalsas({ C });
  const r = await exportarLibreriaSubarbol(
    { peticiones: pet, C, sink, log: () => {}, sleep: async () => {} },
    'lib1',
    [],
  );
  assert.deepStrictEqual(r.avisos, []);
  assert.strictEqual(cerrado, true);
  assert.strictEqual(pet.pedidas.length, 0);
});

test('subarbol: si la petición falla (timeout), no guarda y anota el motivo', async () => {
  const C = coleccionesFalsas({});
  const guardados = [];
  const errores = new Map();
  const sink = { agregar: async (d) => guardados.push(d), cerrar: async () => {} };
  const pet = peticionesFalsas({ C, errores, respuestas: { 'descendantLibraryNodes:r1': false } });
  const r = await exportarLibreriaSubarbol(
    { peticiones: pet, C, sink, log: () => {}, sleep: async () => {}, errores },
    'lib1',
    [{ _id: 'r1' }],
  );
  assert.strictEqual(guardados.length, 0);
  assert.ok(errores.size > 0);
  assert.strictEqual(r.errores, errores);
});

test('subarbol: progreso se llama por cada raíz con detalle', async () => {
  const docs = {
    r1: [{ _id: 'r1', description: { text: 'x' } }],
    r2: [{ _id: 'r2', description: { text: 'y' } }],
  };
  const C = coleccionesFalsas(docs);
  const progreso = [];
  const sink = { agregar: async () => {}, cerrar: async () => {} };
  const pet = peticionesFalsas({ C });
  await exportarLibreriaSubarbol(
    { peticiones: pet, C, sink, log: () => {}, sleep: async () => {}, progreso: (n, t) => progreso.push([n, t]) },
    'lib1',
    [{ _id: 'r1' }, { _id: 'r2' }],
  );
  assert.deepStrictEqual(progreso, [[1, 2], [2, 2]]);
});