// Rutas compartidas entre el exportador (run-export.js) y la auditoría (export/auditoria.js).
const path = require('path');
const config = require('../config');

// rutaLog es relativa a la raíz del proyecto; si empieza por "data/" se resuelve dentro de DATA_DIR
// (así DATA_DIR=... también mueve el registro). Una ruta absoluta se respeta tal cual.
function rutaLogPeticiones(cfg = config) {
  const r = cfg.exportador.rutaLog;
  if (path.isAbsolute(r)) return r;
  if (/^data[\\/]/.test(r)) return path.join(cfg.paths.data, r.slice(5));
  return path.resolve(cfg.paths.root, r);
}

module.exports = { rutaLogPeticiones };
