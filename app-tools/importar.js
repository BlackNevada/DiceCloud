// Importa a tu Mongo local: librerías, colecciones, o ambas (por defecto).
//   node importar.js        (o -lc) → librerías y luego colecciones
//   node importar.js -l             → solo librerías
//   node importar.js -c             → solo colecciones
const config = require('./config');
require('./lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('./lib/i18n');
const { conMongo, usuarioLocalValido } = require('./lib/mongo');
const { importarLibrerias, importarColecciones } = require('./lib/importar');

const ayuda = () => t('import.ayuda');

function leerArgs(argv) {
  const a = { librerias: false, colecciones: false, esquema: 'web', migrarEsquema: false, solo: [], dryRun: config.dryRun, sinSuscribir: config.noSubscribe, ayuda: false };
  const largas = {
    '--librerias': () => { a.librerias = true; },
    '--colecciones': () => { a.colecciones = true; },
    '--web': () => { a.esquema = 'web'; },
    '--local': () => { a.esquema = 'local'; },
    '--migrar-esquema': () => { a.migrarEsquema = true; },
    '--dry-run': () => { a.dryRun = true; },
    '--sin-suscribir': () => { a.sinSuscribir = true; },
    '--ayuda': () => { a.ayuda = true; },
    '--help': () => { a.ayuda = true; },
  };
  const letras = { l: '--librerias', c: '--colecciones', w: '--web', d: '--dry-run', s: '--sin-suscribir', h: '--ayuda' };

  for (const raw of argv.slice(2)) {
    if (raw.startsWith('--lang=')) {
      continue; // lo procesa lib/cli-lang.js
    } else if (raw.startsWith('--solo=')) {
      a.solo.push(...raw.slice(7).split(',').filter(Boolean));
    } else if (raw.startsWith('--')) {
      if (!largas[raw]) throw new Error(t('import.opcionDesconocida', raw));
      largas[raw]();
    } else if (/^-[a-z]+$/i.test(raw)) {
      for (const ch of raw.slice(1)) {
        const larga = letras[ch];
        if (!larga) throw new Error(t('import.opcionDesconocidaLetra', ch, raw));
        largas[larga]();
      }
    } else {
      throw new Error(t('import.opcionDesconocida', raw));
    }
  }
  if (!a.librerias && !a.colecciones) { a.librerias = true; a.colecciones = true; } // por defecto, ambas
  return a;
}

async function main() {
  const args = leerArgs(process.argv);
  if (args.ayuda) { console.log(ayuda()); return; }

  await conMongo(async (db) => {
    if (!(await usuarioLocalValido(db))) { process.exitCode = 1; return; }

    const informe = [];
    if (args.librerias) {
      const r = await importarLibrerias(db, { dryRun: args.dryRun, esquema: args.esquema, migrarEsquema: args.migrarEsquema, solo: args.solo });
      if (r.error) { console.error(t('import.errLibrerias', r.error)); process.exitCode = 1; }
      else informe.push(t('import.informeLibrerias', r.librerias, r.nodos, r.conProblemas ? t('import.conProblemas', r.conProblemas) : ''));
      if (r.conProblemas) process.exitCode = 1;
      if (r.error || r.conProblemas) return;
    }
    if (args.colecciones) {
      const r = await importarColecciones(db, { dryRun: args.dryRun, sinSuscribir: args.sinSuscribir, esquema: args.esquema });
      if (r.error) { console.error(t('import.errColecciones', r.error)); process.exitCode = 1; }
      else informe.push(t('import.informeColecciones', r.colecciones, r.existen, r.librerias, r.conNodos, r.suscrito ? t('import.usuarioSuscrito') : ''));
    }

    console.log(t('import.resumen', args.dryRun ? t('import.sufijoDryRun') : '', args.esquema === 'web' ? t('import.sufijoEsquemaWeb') : ''));
    informe.forEach((l) => console.log(` - ${l}`));
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { leerArgs };
