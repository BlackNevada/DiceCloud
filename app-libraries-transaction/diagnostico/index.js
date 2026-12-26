// Menú de diagnósticos (solo lectura). No ejecuta nada por sí solo.
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');
const FILAS = [
  ['npm run diagnostico', 'diag.general'],
  ['npm run diag:cond', 'diag.condiciones'],
  ['npm run diag:ref', 'diag.referencias'],
  ['npm run diag:pj', 'diag.personaje'],
  ['npm run diag:arbol', 'diag.arbol'],
  ['npm run diag:desc', 'diag.descendientes'],
  ['npm run diag:explorar', 'diag.explorar'],
];
console.log(t('diag.menuTitulo'));
for (const [cmd, clave] of FILAS) console.log(`  ${cmd.padEnd(28)} → ${t(clave)}`);