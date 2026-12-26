// Orquestador del exportador: abre Firefox (Playwright) con perfil persistente, inyecta
// ritmo.js + peticiones.js + modo-nodo.js + modo-subarbol.js + modo-hibrido.js + browser-export.js
// y guarda todo en disco (caché reanudable + archivos finales en data/raw/ + registro de peticiones).
const fs = require('fs');
const path = require('path');
const config = require('../config');
const cache = require('../lib/cache');
const { escribirJson, leerJson } = require('../lib/fsx');
require('../lib/cli-lang').aplicarIdioma(process.argv);
const { t } = require('../lib/i18n');
const sesion = require('./sesion');
const { rutaLogPeticiones } = require('../lib/rutas');

const MODOS_VALIDOS = ['subarbol', 'hibrido', 'nodo'];

const ayuda = () => t('export.ayuda');

function leerArgs(argv) {
  const a = {
    ids: [], nombres: [], tandas: [], batches: [], coleccion: null, todas: false, referenciadas: false,
    contar: false, rehacer: false, sinColecciones: false, modo: null, ayuda: false,
  };
  for (const raw of argv.slice(2)) {
    const [k, ...resto] = raw.replace(/^--/, '').split('=');
    const v = resto.join('=');
    switch (k) {
      case 'tanda':
        console.warn(t('export.tandaObsoleta'));
        a.tandas.push(...v.split(',').filter(Boolean));
        break;
      case 'batch':
        a.batches.push(...v.split(',').filter(Boolean));
        break;
      case 'modo':
        a.modo = v;
        break;
      case 'ligero':
        a.modo = 'nodo';
        break;
      case 'hibrido':
        console.warn(t('export.hibridoObsoleto'));
        a.modo = 'hibrido';
        break;
      case 'ids': a.ids.push(...v.split(',').filter(Boolean)); break;
      case 'nombre': a.nombres.push(v); break;
      case 'coleccion': a.coleccion = v; break;
      case 'todas': a.todas = true; break;
      case 'referenciadas': a.referenciadas = true; break;
      case 'contar': a.contar = true; break;
      case 'rehacer': a.rehacer = true; break;
      case 'sin-colecciones': a.sinColecciones = true; break;
      case 'ayuda': case 'help': a.ayuda = true; break;
      case 'lang': break;
      default: throw new Error(t('export.opcionDesconocida', k));
    }
  }
  return a;
}

// ---- Estado del ritmo y registro de peticiones ----
const ESTADO = path.join(config.paths.cache, 'estado.json');
const leerEstado = () => { try { return leerJson(ESTADO); } catch { return {}; } };
const guardarEstado = (parcial) => escribirJson(ESTADO, { ...leerEstado(), ...parcial });


function estadoParaRitmo(crudo) {
  const e = crudo && typeof crudo === 'object' ? crudo : {};
  return Number.isFinite(e.intervalo) ? { intervalo: e.intervalo } : {};
}

const nuevoRunId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

const construirScript = () => [
  'ritmo.js',
  'peticiones.js',
  'modo-nodo.js',
  'modo-subarbol.js',
  'modo-hibrido.js',
  'browser-export.js',
].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n;\n');

async function main() {
  const args = leerArgs(process.argv);
  if (args.ayuda) { console.log(ayuda()); return; }

  // Modo: --modo, o config.exportador.modo. Validar.
  const modo = args.modo || config.exportador.modo || 'hibrido';
  if (!MODOS_VALIDOS.includes(modo)) {
    throw new Error(t('export.modoDesconocido', modo, MODOS_VALIDOS.join(', ')));
  }

  const ids = [...args.ids];
  const tandas = [...args.tandas, ...args.batches];
  for (const tanda of tandas) {
    const lista = config.batches[tanda];
    if (!lista) throw new Error(t('export.tandaDesconocida', tanda, Object.keys(config.batches).join(', ')));
    ids.push(...lista);
  }
  if (!ids.length && !args.nombres.length && !args.coleccion && !args.todas) {
    console.log(ayuda());
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(config.paths.raw, { recursive: true });
  fs.mkdirSync(config.paths.cache, { recursive: true });

  const runId = nuevoRunId();
  const logPeticiones = rutaLogPeticiones();
  const SCRIPT = construirScript();

  const opciones = () => {
    const ritmoEstado = estadoParaRitmo(leerEstado());
    return {
      ...config.exportador,
      intervaloInicialMs: ritmoEstado.intervalo ?? config.exportador.intervaloInicialMs,
      ritmo: {
        intervaloMinMs: config.exportador.intervaloMinMs,
        intervaloInicialMs: config.exportador.intervaloInicialMs,
        intervaloMaxMs: config.exportador.intervaloMaxMs,
        jitterMaxMs: config.exportador.jitterMaxMs,
        backoffFactor: config.exportador.backoffFactor,
        backoffMaxMs: config.exportador.backoffMaxMs,
      },
      ritmoEstado,
      runId,
      modo,
      logPeticiones: config.exportador.logPeticiones,
      ids: [...new Set(ids)],
      nombres: args.nombres,
      coleccion: args.coleccion,
      todas: args.todas,
      referenciadas: args.referenciadas,
      contar: args.contar,
      guardarColecciones: !args.sinColecciones,
    };
  };

  const context = await sesion.lanzarNavegador(config);
  try {
    const page = context.pages()[0] || (await context.newPage());
    page.on('console', (m) => { if (m.text().startsWith('[dc]')) console.log(m.text().slice(5)); });
    page.on('pageerror', (e) => console.error('[página]', e.message));

    const rehechas = new Set();
    await page.exposeFunction('__dc_colecciones', (cols) => {
      if (!cols.length) { console.warn(t('export.sinColecciones')); return; }
      escribirJson(config.paths.colecciones, cols);
      console.log(t('export.coleccionesGuardadas', cols.length, config.paths.colecciones));
    });
    await page.exposeFunction('__dc_cacheados', (libId) => [...cache.leerDetalles(libId).keys()]);
    await page.exposeFunction('__dc_esqueleto', (libId, library, nodes) => {
      if (args.rehacer && !rehechas.has(libId)) { cache.borrar(libId); rehechas.add(libId); }
      cache.guardarEsqueleto(libId, library, nodes);
      return [...cache.leerDetalles(libId).keys()];
    });
    await page.exposeFunction('__dc_detalles', (libId, docs) => { cache.agregarDetalles(libId, docs); });
    await page.exposeFunction('__dc_finalizar', (libId) => cache.finalizar(libId));
    await page.exposeFunction('__dc_ritmo', (estado) => {
      guardarEstado(typeof estado === 'number' ? { intervalo: estado } : estado);
    });
    await page.exposeFunction('__dc_reqlog', (entradas) => {
      if (!config.exportador.logPeticiones) return;
      const lista = Array.isArray(entradas) ? entradas : [entradas];
      if (!lista.length) return;
      fs.mkdirSync(path.dirname(logPeticiones), { recursive: true });
      fs.appendFileSync(logPeticiones, lista.map((e) => JSON.stringify(e)).join('\n') + '\n');
    });

    console.log(t('run.runId', runId));
    console.log(t('export.modo', modo));
    await page.goto(config.web.url);
    await sesion.esperarSesion(page, config);

    let resultado = null;
    const maxIntentos = config.web.maxReinicios + 1;
    for (let intento = 1; intento <= maxIntentos; intento++) {
      try {
        await sesion.inyectar(page, SCRIPT);
        resultado = await page.evaluate((o) => window.__dcExport(o), opciones());
        break;
      } catch (err) {
        console.warn(t('export.interrumpida', String(err.message).split('\n')[0], intento, maxIntentos));
        if (intento === maxIntentos) throw err;
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        await sesion.esperarSesion(page, config);
      }
    }

    if (!resultado || resultado.error) {
      const mensaje = !resultado
        ? t('export.sinResultado')
        : (resultado.error === 'catalogoNoDisponible'
            ? t('export.catalogoNoDisponible')
            : t('export.errorDesconocido', resultado.error));
      console.error(t('common.error', mensaje));
      process.exitCode = 1;
      return;
    }

    console.table(resultado.resumen);
    console.log(t('export.limite', resultado.vecesLimite, resultado.intervalo, (1000 / resultado.intervalo).toFixed(1)));
    if (resultado.resumen.some((r) => r.sinDetalle && r.sinDetalle !== '-')) {
      console.log(t('export.incompletas'));
    } else if (!args.contar) {
      console.log(t('export.siguientePaso'));
    }
  } finally {
    await context.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(t('common.error', err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}

module.exports = { leerArgs, construirScript, estadoParaRitmo, rutaLogPeticiones, nuevoRunId };