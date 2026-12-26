// Caché en disco del exportador: permite cortar y reanudar sin volver a pedir nodos.
//   data/cache/<libId>/esqueleto.json   → documento de la librería + lista de nodos (esqueleto)
//   data/cache/<libId>/detalle.ndjson   → un nodo completo por línea (se va añadiendo)
const fs = require('fs');
const path = require('path');
const { paths } = require('../config');
const { leerJson, escribirJson, safeName } = require('./fsx');

const dirLib = (libId) => path.join(paths.cache, libId);
const fEsqueleto = (libId) => path.join(dirLib(libId), 'esqueleto.json');
const fDetalle = (libId) => path.join(dirLib(libId), 'detalle.ndjson');

function guardarEsqueleto(libId, library, nodes) {
  escribirJson(fEsqueleto(libId), { library, nodes });
}

// Map _id → nodo completo. La última línea de cada id gana; las líneas cortadas se ignoran.
function leerDetalles(libId) {
  const mapa = new Map();
  if (!fs.existsSync(fDetalle(libId))) return mapa;
  for (const linea of fs.readFileSync(fDetalle(libId), 'utf8').split('\n')) {
    if (!linea) continue;
    try {
      const d = JSON.parse(linea);
      if (d && d._id) mapa.set(d._id, d);
    } catch { /* línea truncada por una interrupción */ }
  }
  return mapa;
}

function agregarDetalles(libId, docs) {
  if (!docs.length) return;
  fs.mkdirSync(dirLib(libId), { recursive: true });
  fs.appendFileSync(fDetalle(libId), `${docs.map((d) => JSON.stringify(d)).join('\n')}\n`);
}

const borrar = (libId) => fs.rmSync(dirLib(libId), { recursive: true, force: true });

// Une esqueleto + detalle. Escribe data/raw/<nombre>_<id>.json SOLO si todos los nodos tienen detalle.
function finalizar(libId) {
  if (!fs.existsSync(fEsqueleto(libId))) throw new Error(`Sin esqueleto en caché para ${libId}`);
  const { library, nodes } = leerJson(fEsqueleto(libId));
  const detalles = leerDetalles(libId);
  const completos = nodes.map((n) => detalles.get(n._id) || n);
  const sinDetalle = nodes.filter((n) => !detalles.has(n._id)).length;
  const refs = completos.filter((n) => n.type === 'reference');
  const refsSinDestino = refs.filter((n) => !n.ref).length;

  const reporte = {
    librería: library.name ?? libId,
    nodos: nodes.length,
    references: refs.length,
    refsSinDestino,
    sinDetalle,
    archivo: null,
  };
  if (sinDetalle === 0) {
    const archivo = path.join(paths.raw, `${safeName(library.name ?? libId)}_${libId}.json`);
    escribirJson(archivo, { library, libraryNodes: completos });
    reporte.archivo = archivo;
  }
  return reporte;
}

module.exports = { guardarEsqueleto, leerDetalles, agregarDetalles, borrar, finalizar };
