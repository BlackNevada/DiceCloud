const fs = require('fs');
const path = require('path');
const config = require('../config');
const { rutaLogPeticiones } = require('../lib/rutas');

const TOLERANCIA_MS = 50;

function leerLog(ruta) {
  if (!fs.existsSync(ruta)) return [];
  const lineas = fs.readFileSync(ruta, 'utf8').split('\n');
  const entradas = [];
  for (const linea of lineas) {
    if (!linea.trim()) continue;
    try { entradas.push(JSON.parse(linea)); } catch { /* línea truncada */ }
  }
  return entradas;
}

// Pura: métricas a partir de entradas ya parseadas (formato de peticiones.js).
// Solo audita un runId (o el más reciente) para que los ts (performance.now de la página) sean comparables.
function auditar(entradas, { toleranciaMs = TOLERANCIA_MS, intervaloMinMs = 1000, runId = null } = {}) {
  if (!entradas.length) return { total: 0, unsubs: 0, minIntervalo: null, maxEnVentana1s: 0, vecesLimite: 0, esperaMaxima: 0, tasaEfectiva: 0, violaciones: [], runId: null };

  // Determinar runId: el pasado, o el más reciente (mayor hora).
  const run = runId ?? entradas
    .filter((e) => e.runId)
    .sort((a, b) => (b.hora ?? 0) - (a.hora ?? 0))[0]?.runId ?? null;

  const delRun = entradas.filter((e) => !run || e.runId === run);
  const peticiones = delRun.filter((e) => e.tipo === 'sub').sort((a, b) => a.ts - b.ts);
  const unsubs = delRun.filter((e) => e.tipo === 'unsub');

  if (!peticiones.length) return { total: 0, unsubs: unsubs.length, minIntervalo: null, maxEnVentana1s: 0, vecesLimite: 0, esperaMaxima: 0, tasaEfectiva: 0, violaciones: [], runId: run };

  const inicios = peticiones.map((e) => e.ts);
  let minIntervalo = Infinity;
  for (let i = 1; i < inicios.length; i++) {
    const gap = inicios[i] - inicios[i - 1];
    if (gap < minIntervalo) minIntervalo = gap;
  }

  // Máximo de inicios dentro de una ventana deslizante de `ventanaMs`
  const maxEnVentana = (ventanaMs) => {
    let max = 0;
    let j = 0;
    for (let i = 0; i < inicios.length; i++) {
      while (inicios[i] - inicios[j] >= ventanaMs) j++;
      max = Math.max(max, i - j + 1);
    }
    return max;
  };
  const maxEnVentana1s = maxEnVentana(1000);                 // el valor honesto, para informar
  const ventanaTolMs = 1000 - toleranciaMs;                  // para decidir violaciones, con la misma tolerancia que el intervalo
  const maxEnVentanaTol = maxEnVentana(ventanaTolMs);

  let vecesLimite = 0;
  let esperaMaxima = 0;
  for (const e of peticiones) {
    if (e.res === 'limite') {
      vecesLimite++;
      const espera = Number(e.esperaMs) || 0;
      if (espera > esperaMaxima) esperaMaxima = espera;
    }
  }

  const violaciones = [];
  for (let i = 1; i < inicios.length; i++) {
    const gap = inicios[i] - inicios[i - 1];
    if (gap < intervaloMinMs - toleranciaMs) {
      violaciones.push({ tipo: 'intervalo', ts: inicios[i], detalle: `gap ${gap} ms < ${intervaloMinMs - toleranciaMs}` });
    }
  }
  if (maxEnVentanaTol > 1) {
    violaciones.push({ tipo: 'ventana1s', ts: inicios[0], detalle: `${maxEnVentanaTol} peticiones en menos de ${ventanaTolMs} ms` });
  }

  const tasaEfectiva = inicios.length > 1
    ? (inicios.length - 1) / ((inicios[inicios.length - 1] - inicios[0]) / 1000)
    : 0;

  return {
    total: peticiones.length, unsubs: unsubs.length,
    minIntervalo: minIntervalo === Infinity ? null : minIntervalo,
    maxEnVentana1s, vecesLimite, esperaMaxima, tasaEfectiva, violaciones, runId: run,
  };
}

function formatoTexto(r) {
  return [
    `runId: ${r.runId ?? '-'}`,
    `Peticiones: ${r.total} | unsubs (aparte): ${r.unsubs}`,
    `Intervalo mínimo entre inicios: ${r.minIntervalo ?? '-'} ms`,
    `Máximo en ventana de 1 s: ${r.maxEnVentana1s}`,
    `Límites alcanzados: ${r.vecesLimite} | espera máxima pedida: ${r.esperaMaxima} ms`,
    `Tasa efectiva: ${r.tasaEfectiva.toFixed(2)} req/s`,
    r.violaciones.length
      ? `❌ ${r.violaciones.length} violación(es):\n${r.violaciones.map((v) => `   - ${v.tipo} en ts ${v.ts}: ${v.detalle}`).join('\n')}`
      : '✅ Sin violaciones del ritmo',
  ].join('\n');
}

function main() {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? '').slice(k.length + 3);
  const rutaArg = arg('ruta');
  const runId = arg('run') || null;
  const json = process.argv.includes('--json');

  const ruta = rutaArg ? path.resolve(rutaArg) : rutaLogPeticiones();

  let entradas = leerLog(ruta);
  if (runId) entradas = entradas.filter((e) => e.runId === runId);
  if (!entradas.length) {
    console.log(`Sin entradas en ${ruta}${runId ? ` para runId ${runId}` : ''}`);
    process.exitCode = 0;
    return;
  }

  const r = auditar(entradas, { intervaloMinMs: config.exportador.intervaloMinMs, runId });
  console.log(json ? JSON.stringify(r, null, 2) : formatoTexto(r));
  process.exitCode = r.violaciones.length ? 1 : 0;
}

if (require.main === module) main();

module.exports = { leerLog, auditar, formatoTexto };