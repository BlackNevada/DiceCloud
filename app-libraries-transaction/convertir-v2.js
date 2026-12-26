// Convierte data/raw/*.json (esquema web) → data/v2/*.json (esquema local root/left/right).
// No modifica los originales y solo escribe un archivo si pasa todas las validaciones.
const fs = require('fs');
const path = require('path');
const { paths } = require('./config');
require('./lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('./lib/i18n');
const { leerJson, escribirJson, listarJson } = require('./lib/fsx');
const { convertir, esEsquemaNuevo } = require('./lib/convert');

const archivos = listarJson(paths.raw);
if (!archivos.length) {
  console.error(t('convert.sinArchivos', paths.raw));
  process.exit(1);
}
fs.mkdirSync(paths.v2, { recursive: true });

let fallos = 0;
for (const archivo of archivos) {
  const data = leerJson(path.join(paths.raw, archivo));
  if (!data.library?._id || !Array.isArray(data.libraryNodes)) {
    console.warn(t('convert.formatoInesperado', archivo));
    fallos++;
    continue;
  }

  if (esEsquemaNuevo(data.libraryNodes)) {
    fs.copyFileSync(path.join(paths.raw, archivo), path.join(paths.v2, archivo));
    console.log(t('convert.yaNuevo', archivo));
    continue;
  }

  const { nuevos, problemas } = convertir(data);
  if (problemas.length) {
    console.error(t('convert.conProblemas', archivo, problemas.length));
    problemas.slice(0, 10).forEach((p) => console.error('   -', p));
    fallos++;
    continue;
  }
  escribirJson(path.join(paths.v2, archivo), { ...data, libraryNodes: nuevos });
  console.log(t('convert.convertido', archivo, nuevos.length));
}
process.exitCode = fallos ? 1 : 0;
