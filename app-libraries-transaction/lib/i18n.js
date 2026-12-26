// Internacionalización de los mensajes del programa (no de los datos).
// Catálogos en lib/i18n/{es,en}.js. Prioridad de idioma: --lang=xx > DC_LANG > config.idioma.
const es = require('./i18n/es');
const en = require('./i18n/en');

const CATALOGOS = { es, en };
const DISPONIBLES = Object.keys(CATALOGOS);
let idiomaActual = 'es';

function normalizar(i) {
  if (!i) return 'es';
  const c = String(i).toLowerCase().slice(0, 2);
  return DISPONIBLES.includes(c) ? c : 'es';
}

function setIdioma(i) {
  idiomaActual = normalizar(i);
  return idiomaActual;
}

function getIdioma() {
  return idiomaActual;
}

// t('clave', a0, a1, ...) sustituye {0}, {1}, ... Si falta la clave en el idioma
// actual cae a es; si tampoco está, devuelve la propia clave.
function t(clave, ...args) {
  const cat = CATALOGOS[idiomaActual] || es;
  let texto = cat[clave];
  if (texto === undefined) texto = es[clave];
  if (texto === undefined) return clave;
  return String(texto).replace(/\{(\d+)\}/g, (m, i) => (args[Number(i)] !== undefined ? String(args[Number(i)]) : m));
}

// Claves de es que faltan en cada idioma (es es la referencia).
function clavesFaltantes() {
  const faltan = {};
  const base = Object.keys(es);
  for (const [id, cat] of Object.entries(CATALOGOS)) faltan[id] = base.filter((k) => !(k in cat));
  return faltan;
}

module.exports = { t, setIdioma, getIdioma, DISPONIBLES, clavesFaltantes };
