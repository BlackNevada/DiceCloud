const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

delete process.env.DC_LANG; // los tests de prioridad controlan el entorno ellos mismos

const { t, setIdioma, getIdioma, clavesFaltantes, DISPONIBLES } = require('../lib/i18n');
const es = require('../lib/i18n/es');
const en = require('../lib/i18n/en');
const { aplicarIdioma } = require('../lib/cli-lang');

const ROOT = path.join(__dirname, '..');
const placeholders = (s) => [...new Set([...String(s).matchAll(/\{(\d+)\}/g)].map((m) => m[1]))].sort();

test('es y en tienen las mismas claves', () => {
  const f = clavesFaltantes();
  for (const id of DISPONIBLES) assert.deepEqual(f[id], [], `faltan claves en ${id}: ${f[id].join(', ')}`);
  assert.deepEqual(Object.keys(en).filter((k) => !(k in es)), [], 'claves de en que no existen en es');
});

test('cada clave usa los mismos {n} en es y en', () => {
  for (const k of Object.keys(es)) {
    if (!(k in en)) continue; // lo cubre el test anterior
    assert.deepEqual(placeholders(en[k]), placeholders(es[k]), `placeholders distintos en "${k}"`);
  }
});

test('todas las claves usadas en el código existen en es', () => {
  const carpetas = ['.', 'export', 'diagnostico', 'mantenimiento', 'lib'];
  const archivos = [];
  const recorrer = (dir, prof = 0) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (prof < 3 && !['node_modules', 'i18n', 'data'].includes(e.name)) recorrer(p, prof + 1); }
      else if (e.name.endsWith('.js')) archivos.push(p);
    }
  };
  for (const c of carpetas) {
    const dir = path.join(ROOT, c);
    if (c === '.') { for (const e of fs.readdirSync(dir)) if (e.endsWith('.js')) archivos.push(path.join(dir, e)); }
    else recorrer(dir);
  }
  const re = /['"`]((?:common|export|import|convert|mongo|diag|explorar|mant|cli)\.[A-Za-z0-9_.]+)['"`]/g;
  const usadas = new Map();
  for (const a of new Set(archivos)) {
    if (a.includes(`${path.sep}browser-export.js`)) continue; // corre en la página, sin i18n
    const src = fs.readFileSync(a, 'utf8');
    for (const m of src.matchAll(re)) usadas.set(m[1], path.relative(ROOT, a));
  }
  assert.ok(usadas.size > 0, 'no se encontró ninguna clave en el código');
  const sinDefinir = [...usadas].filter(([k]) => !(k in es)).map(([k, a]) => `${k} (${a})`);
  assert.deepEqual(sinDefinir, [], `claves usadas y no definidas en es:\n  ${sinDefinir.join('\n  ')}`);
});

test('t() sustituye {0}, {1} y deja intacto el marcador sin argumento', () => {
  es['__test.interp'] = 'a {0}/{1} y {0}';
  en['__test.interp'] = 'b {0}/{1} and {0}';
  try {
    setIdioma('es'); assert.equal(t('__test.interp', 1, 2), 'a 1/2 y 1');
    setIdioma('en'); assert.equal(t('__test.interp', 1, 2), 'b 1/2 and 1');
    assert.equal(t('__test.interp', 1), 'b 1/{1} and 1');
    assert.equal(t('__test.interp', 0, 0), 'b 0/0 and 0'); // el 0 cuenta como argumento
  } finally { delete es['__test.interp']; delete en['__test.interp']; setIdioma('es'); }
});

test('t() cae a es si falta la clave en el idioma actual, y a la clave si no está en ninguno', () => {
  es['__test.solo_es'] = 'solo en es';
  try {
    setIdioma('en');
    assert.equal(t('__test.solo_es'), 'solo en es');
    assert.equal(t('__test.no.existe'), '__test.no.existe');
  } finally { delete es['__test.solo_es']; setIdioma('es'); }
});

test('idioma desconocido o vacío cae a es', () => {
  assert.equal(setIdioma('fr'), 'es');
  assert.equal(setIdioma(undefined), 'es');
  assert.equal(setIdioma('EN-us'), 'en');
  assert.equal(getIdioma(), 'en');
  setIdioma('es');
});

test('prioridad del idioma: --lang > DC_LANG > config.idioma', () => {
  delete process.env.DC_LANG;
  assert.equal(aplicarIdioma(['node', 'x']), 'es');
  process.env.DC_LANG = 'en';
  assert.equal(aplicarIdioma(['node', 'x']), 'en');
  assert.equal(aplicarIdioma(['node', 'x', '--lang=es']), 'es');
  assert.equal(aplicarIdioma(['node', 'x', '--lang=fr']), 'es');
  delete process.env.DC_LANG;
  setIdioma('es');
});

test('los parsers de argumentos aceptan --lang sin tratarlo como opción desconocida', () => {
  const { leerArgs } = require('../importar');
  assert.doesNotThrow(() => leerArgs(['node', 'importar.js', '--lang=en', '-d']));
  const { leerArgs: leerBorrar } = require('../mantenimiento/borrar-libreria');
  assert.doesNotThrow(() => leerBorrar(['node', 'borrar-libreria.js', '--lang=en']));
  const { leerArgs: leerExplorar } = require('../diagnostico/explorar');
  assert.doesNotThrow(() => leerExplorar(['node', 'explorar.js', 'Dwarf', '--lang=en']));
});
