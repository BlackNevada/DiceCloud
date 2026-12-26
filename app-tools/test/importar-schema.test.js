const test = require('node:test');
const assert = require('node:assert/strict');
const { validarBiblioteca, filtroEsquemaOpuesto } = require('../lib/importar');
const { leerArgs } = require('../importar');

const library = { _id: 'library-id', name: 'Test library' };
const webData = {
  library,
  libraryNodes: [
    {
      _id: 'root-node',
      type: 'folder',
      parent: { id: library._id, collection: 'libraries' },
      ancestors: [{ id: library._id, collection: 'libraries' }],
      order: 0,
    },
    {
      _id: 'child-node',
      type: 'folder',
      parent: { id: 'root-node', collection: 'libraryNodes' },
      ancestors: [
        { id: library._id, collection: 'libraries' },
        { id: 'root-node', collection: 'libraryNodes' },
      ],
      order: 1,
    },
  ],
};

test('master schema is the importer default', () => {
  assert.equal(leerArgs(['node', 'importar.js']).esquema, 'web');
  assert.equal(leerArgs(['node', 'importar.js', '--local']).esquema, 'local');
  assert.equal(leerArgs(['node', 'importar.js', '--migrar-esquema']).migrarEsquema, true);
});

test('accepts a correctly nested master library', () => {
  assert.doesNotThrow(() => validarBiblioteca(webData, 'web', 'test.json'));
  assert.doesNotThrow(() => validarBiblioteca({ library, libraryNodes: [] }, 'web', 'empty.json'));
});

test('rejects develop-format nodes when importing to master', () => {
  const data = {
    library,
    libraryNodes: [{
      _id: 'root-node',
      root: { id: library._id, collection: 'libraries' },
      left: 1,
      right: 2,
    }],
  };
  assert.throws(() => validarBiblioteca(data, 'web', 'test.json'), /esquema master/);
});

test('rejects master nodes when importing to develop', () => {
  assert.throws(() => validarBiblioteca(webData, 'local', 'test.json'), /esquema local/);
});

test('accepts a correctly nested develop library', () => {
  const data = {
    library,
    libraryNodes: [
      { _id: 'root-node', root: { id: library._id }, left: 1, right: 4 },
      { _id: 'child-node', root: { id: library._id }, parentId: 'root-node', left: 2, right: 3 },
    ],
  };
  assert.doesNotThrow(() => validarBiblioteca(data, 'local', 'test.json'));
});

test('rejects local parent IDs that do not match nested-set bounds', () => {
  const data = {
    library,
    libraryNodes: [
      { _id: 'root-node', root: { id: library._id }, left: 1, right: 4 },
      { _id: 'child-node', root: { id: library._id }, left: 2, right: 3 },
    ],
  };
  assert.throws(() => validarBiblioteca(data, 'local', 'test.json'), /parentId no coincide/);
});

test('rejects missing parent nodes in a master library', () => {
  const data = {
    library,
    libraryNodes: [{
      _id: 'orphan-node',
      parent: { id: 'missing-node', collection: 'libraryNodes' },
      ancestors: [
        { id: library._id, collection: 'libraries' },
        { id: 'missing-node', collection: 'libraryNodes' },
      ],
      order: 0,
    }],
  };
  assert.throws(() => validarBiblioteca(data, 'web', 'test.json'), /parent\/ancestors|cadena ancestors/);
});

test('detects opposite-schema documents without touching matching nodes', () => {
  assert.deepEqual(filtroEsquemaOpuesto('web'), {
    root: { $exists: true },
    ancestors: { $exists: false },
  });
  assert.deepEqual(filtroEsquemaOpuesto('local'), {
    ancestors: { $exists: true },
    root: { $exists: false },
  });
});
