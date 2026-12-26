// Resuelve el idioma de la CLI: --lang=xx > DC_LANG > config.idioma ('es').
const config = require('../config');
const { setIdioma } = require('./i18n');

function aplicarIdioma(argv = process.argv) {
  const arg = argv.find((a) => a.startsWith('--lang='));
  const deCli = arg ? arg.slice('--lang='.length) : null;
  const deEnv = process.env.DC_LANG || null;
  const deConfig = config.idioma || 'es';
  return setIdioma(deCli || deEnv || deConfig);
}

module.exports = { aplicarIdioma };
