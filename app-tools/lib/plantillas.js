// Plantillas: nodos REALES de tu base (extraídos con `npm run plantillas`) que se clonan para crear
// nodos nuevos con la misma forma que usan las librerías actuales.
const path = require('path');
const config = require('../config');
const { leerJson } = require('./fsx');

const ARCHIVO = path.join(config.paths.data, 'plantillas.json');

// Campos propios de cada nodo concreto (o del SRD) que no deben heredarse al clonar
const LIMPIAR = ['_id', 'root', 'left', 'right', 'parentId', 'ancestors', 'parent', 'order', 'icon', 'color', 'cache', 'slotFillerCondition',
  'slotFillerConditionNote', 'slotFillerType', 'slotQuantityFilled', 'fillSlots', 'searchable', 'libraryTags', 'tags'];

function cargar() {
  try { return leerJson(ARCHIVO); } catch { return {}; }
}

const clon = (o) => JSON.parse(JSON.stringify(o));

// Sustituye, en cualquier parte del objeto, las cadenas exactamente iguales a `de` por `a`
function reemplazarCadenas(valor, de, a) {
  if (typeof valor === 'string') return valor === de ? a : valor;
  if (Array.isArray(valor)) return valor.map((v) => reemplazarCadenas(v, de, a));
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, reemplazarCadenas(v, de, a)]));
  return valor;
}

// Deja vacíos los textos largos heredados de la plantilla
function vaciarTextos(nodo) {
  for (const k of ['summary', 'description']) {
    if (!(k in nodo)) continue;
    nodo[k] = typeof nodo[k] === 'string' ? '' : { text: '' };
  }
}

// Crea un nodo de árbol a partir de la plantilla `clave` (si existe) y aplica `cambios`.
// Si no hay plantilla, parte de un nodo mínimo del tipo pedido.
function crear(plantillas, clave, cambios = {}, tipo = null) {
  const base = plantillas[clave];
  const origen = base ? clon(base) : { type: tipo ?? clave };
  for (const k of LIMPIAR) delete origen[k];
  vaciarTextos(origen);
  return { ...origen, tags: [], libraryTags: [], ...cambios, hijos: [] };
}

// Escribe un texto en el campo de descripción del nodo, respetando la forma de la plantilla
// ({ text } o texto plano)
function ponerTexto(nodo, texto) {
  const campo = ['description', 'summary'].find((k) => k in nodo) ?? 'description';
  nodo[campo] = typeof nodo[campo] === 'string' ? texto : { text: texto };
}

module.exports = { ARCHIVO, cargar, crear, ponerTexto, reemplazarCadenas, clon, LIMPIAR };
