const test = require('node:test');
const assert = require('node:assert/strict');
const { leerArgs } = require('../importar');

test('--solo acepta uno o varios textos y se acumula', () => {
  assert.deepEqual(leerArgs(['node', 'importar.js', '--solo=Otterfolk']).solo, ['Otterfolk']);
  assert.deepEqual(leerArgs(['node', 'importar.js', '--solo=Otterfolk,Jon', '--solo=SRD']).solo, ['Otterfolk', 'Jon', 'SRD']);
  assert.deepEqual(leerArgs(['node', 'importar.js']).solo, []);
});

test('--solo se combina con las demás opciones', () => {
  const a = leerArgs(['node', 'importar.js', '-ld', '--solo=Otterfolk']);
  assert.equal(a.librerias, true);
  assert.equal(a.dryRun, true);
  assert.equal(a.esquema, 'web'); // el esquema predeterminado sigue siendo master
});
