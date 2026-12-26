const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { crearRitmo } = require('../export/ritmo');
const { crearPeticiones, crearRunId, compactarError } = require('../export/peticiones');

// ---------- Relojes ----------
// Reloj falso síncrono: dormir(ms) avanza t y resuelve.
function relojFalso(inicial = 1_000_000) {
  let t = inicial;
  const dormidas = [];
  return { ahora: () => t, dormir: async (ms) => { dormidas.push(ms); t += ms; }, dormidas, t: () => t };
}

// Reloj virtual: dormir() queda pendiente hasta que correr() avanza el tiempo. Permite llamadas realmente concurrentes.
function relojVirtual(inicial = 1_000_000) {
  let t = inicial;
  const pend = [];
  const dormir = (ms) => new Promise((res) => pend.push({ fin: t + ms, res }));
  async function correr(promesa) {
    let listo = false, valor, fallo;
    promesa.then((v) => { listo = true; valor = v; }, (e) => { listo = true; fallo = e; });
    while (!listo) {
      await new Promise((r) => setImmediate(r));
      if (listo) break;
      pend.sort((a, b) => a.fin - b.fin);
      const p = pend.shift();
      if (p) { t = Math.max(t, p.fin); p.res(); }
    }
    if (fallo) throw fallo;
    return valor;
  }
  return { ahora: () => t, dormir, correr, t: () => t };
}

// ---------- Meteor falso ----------
// guion(nombre, args, nDeEsteNombre, nGlobal) → { listoEn?: ms | null, error?: obj, errorEn?: ms }
function meteorFalso(reloj, guion = () => ({ listoEn: 0 })) {
  const llamadas = [];
  return {
    llamadas,
    subscribe(nombre, ...resto) {
      const opts = resto[resto.length - 1];
      const args = resto.slice(0, -1);
      const nNombre = llamadas.filter((l) => l.nombre === nombre).length;
      const comp = guion(nombre, args, nNombre, llamadas.length) || { listoEn: 0 };
      const l = { nombre, args, ts: reloj.ahora(), paradas: 0 };
      llamadas.push(l);
      let fallo = false;
      return {
        ready() {
          if (l.paradas) return false;
          const dt = reloj.ahora() - l.ts;
          if (comp.error) {
            if (!fallo && dt >= (comp.errorEn ?? 0)) { fallo = true; opts.onStop(comp.error); }
            return false;
          }
          return comp.listoEn !== null && comp.listoEn !== undefined && dt >= comp.listoEn;
        },
        stop() { l.paradas++; },
      };
    },
  };
}

const LIMITE = (s) => ({ error: 'too-many-requests', reason: `Error, too many requests. You must wait ${s} seconds before trying again.` });
const RITMO = { intervaloMinMs: 1000, intervaloInicialMs: 1100, jitterMaxMs: 0 };

function montar({ guion, opciones, registrar, runId = 'run-test', reloj = relojFalso() } = {}) {
  const ritmo = crearRitmo({ ...RITMO, ahora: reloj.ahora, dormir: reloj.dormir });
  const espia = { exitos: 0, limites: 0, turnos: 0 };
  const ritmoEspia = {
    esperarTurno: async () => { espia.turnos++; return ritmo.esperarTurno(); },
    alLimite: (e) => { espia.limites++; return ritmo.alLimite(e); },
    alExito: () => { espia.exitos++; return ritmo.alExito(); },
    estadoActual: () => ritmo.estadoActual(),
  };
  const meteor = meteorFalso(reloj, guion);
  const logs = [];
  const P = crearPeticiones({
    meteor, ritmo: ritmoEspia, ahora: reloj.ahora, dormir: reloj.dormir, runId, opciones,
    registrar: registrar === undefined ? async (lote) => { logs.push(...lote); } : registrar,
  });
  return { reloj, ritmo, ritmoEspia, espia, meteor, P, logs };
}

const huecos = (xs) => xs.slice(1).map((x, i) => x - xs[i]);

// ---------- Tests ----------
test('un intento correcto: handle activo, entrada de registro con ts real y runId', async () => {
  const { P, meteor, logs } = montar();
  const r = await P.intentar('libraryNode', ['abc']);
  assert.equal(r.res, 'ok');
  assert.equal(r.handle.activo, true);
  await P.vaciar();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].tipo, 'sub');
  assert.equal(logs[0].nombre, 'libraryNode');
  assert.equal(logs[0].arg, 'abc');
  assert.equal(logs[0].res, 'ok');
  assert.equal(logs[0].runId, 'run-test');
  assert.equal(logs[0].ts, meteor.llamadas[0].ts);
});

test('todas las suscripciones, catálogo incluido, quedan separadas ≥ 1000 ms', async () => {
  const { P, meteor } = montar();
  await P.pedir('libraries', [], { mantener: true });
  await P.pedir('library', ['L1'], { mantener: true });
  await P.pedir('libraryNodes', ['L1', []], { mantener: true });
  for (let i = 0; i < 5; i++) await P.pedir('libraryNode', [`n${i}`], { leer: () => ({ _id: `n${i}` }) });
  assert.equal(meteor.llamadas.length, 8);
  assert.ok(huecos(meteor.llamadas.map((l) => l.ts)).every((h) => h >= 1000), `huecos: ${huecos(meteor.llamadas.map((l) => l.ts))}`);
  assert.deepEqual(meteor.llamadas.slice(0, 3).map((l) => l.nombre), ['libraries', 'library', 'libraryNodes']);
});

test('timeout: se detiene la suscripción y se registran sub (timeout) y unsub', async () => {
  const { P, meteor, logs } = montar({ guion: () => ({ listoEn: null }), opciones: { timeoutMs: 3000 } });
  const t0 = meteor.llamadas.length;
  const r = await P.intentar('libraryNode', ['x']);
  assert.equal(r.res, 'timeout');
  assert.equal(meteor.llamadas[t0].paradas, 1);
  await P.vaciar();
  assert.deepEqual(logs.map((l) => `${l.tipo}:${l.res ?? ''}`), ['sub:timeout', 'unsub:']);
  assert.ok(logs[0].ms >= 3000);
  assert.equal(P.stats().timeouts, 1);
  assert.equal(P.stats().unsub, 1);
});

test('too-many-requests: avisa al ritmo, registra la espera y el error completo, y se vuelca de inmediato', async () => {
  const err = { ...LIMITE(7), details: { timeToReset: 7000, numInvocationsLeft: 0 } };
  const { P, ritmo, espia, logs } = montar({ guion: () => ({ error: err, errorEn: 50 }), opciones: { flushCada: 100 } });
  const r = await P.intentar('libraryNode', ['x']);
  assert.equal(r.res, 'limite');
  assert.equal(espia.limites, 1);
  assert.equal(ritmo.estadoActual().vecesLimite, 1);
  assert.ok(r.esperaMs >= 7500 - 100, `esperaMs=${r.esperaMs}`);
  await Promise.resolve(); // el volcado inmediato ya se encadenó
  await P.vaciar();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].res, 'limite');
  assert.equal(logs[0].err.error, 'too-many-requests');
  assert.deepEqual(logs[0].err.details, { timeToReset: 7000, numInvocationsLeft: 0 });
  assert.ok(logs[0].esperaMs >= 7400);
});

test('un límite NO cuenta como fallo: con maxReintentos 0 igual se consigue en el segundo intento', async () => {
  const { P, meteor } = montar({
    guion: (n, a, nNombre) => (nNombre === 0 ? { error: LIMITE(2), errorEn: 10 } : { listoEn: 0 }),
    opciones: { maxReintentos: 0 },
  });
  const r = await P.pedir('libraryNode', ['x'], { leer: () => ({ _id: 'x' }) });
  assert.equal(r.ok, true);
  assert.equal(r.intentos, 2);
  assert.equal(r.limites, 1);
  assert.ok(meteor.llamadas[1].ts - meteor.llamadas[0].ts >= 2500, 'el segundo intento respeta el bloqueo');
});

test('límite permanente: se rinde tras maxEsperasLimite + 1 intentos y lo dice', async () => {
  const { P, meteor } = montar({ guion: () => ({ error: LIMITE(2), errorEn: 10 }), opciones: { maxEsperasLimite: 3 } });
  const r = await P.pedir('libraryNode', ['x']);
  assert.equal(r.ok, false);
  assert.equal(r.intentos, 4);
  assert.equal(r.motivo, 'too-many-requests');
  assert.ok(huecos(meteor.llamadas.map((l) => l.ts)).every((h) => h >= 2500));
});

test('leer() devuelve null: cuenta como fallo, detiene cada suscripción y se rinde tras maxReintentos + 1', async () => {
  const errores = new Map();
  const { P, meteor, espia, logs } = montar();
  const r = await P.pedir('libraryNode', ['x'], { leer: () => null, errores });
  assert.equal(r.ok, false);
  assert.equal(r.intentos, 3);
  assert.equal(r.motivo, 'lista pero sin documento');
  assert.equal(errores.get('lista pero sin documento'), 3);
  assert.ok(meteor.llamadas.every((l) => l.paradas === 1), 'cada suscripción detenida exactamente una vez');
  assert.equal(espia.exitos, 0);
  await P.vaciar();
  assert.equal(logs.filter((l) => l.tipo === 'unsub').length, 3);
  assert.equal(P.stats().sinDocumento, 3);
});

test('éxito con leer(): devuelve el valor, detiene la suscripción y avisa al ritmo', async () => {
  const { P, meteor, espia } = montar();
  const r = await P.pedir('libraryNode', ['x'], { leer: () => ({ _id: 'x', name: 'N' }) });
  assert.deepEqual(r.valor, { _id: 'x', name: 'N' });
  assert.equal(r.handle, null);
  assert.equal(meteor.llamadas[0].paradas, 1);
  assert.equal(espia.exitos, 1);
});

test('error que no es de límite: cuenta como fallo, anota el motivo y pausa 500 ms × fallos', async () => {
  const errores = new Map();
  const { P, reloj } = montar({ guion: () => ({ error: { error: 'internal-server-error', reason: 'boom' }, errorEn: 0 }) });
  const r = await P.pedir('libraryNode', ['x'], { errores });
  assert.equal(r.ok, false);
  assert.equal(r.intentos, 3);
  assert.equal(r.motivo, 'internal-server-error boom');
  assert.equal(errores.get('internal-server-error boom'), 3);
  assert.ok(reloj.dormidas.includes(500) && reloj.dormidas.includes(1000) && reloj.dormidas.includes(1500), `pausas: ${[...new Set(reloj.dormidas)]}`);
});

test('mantener: devuelve el handle activo; detener() es idempotente y registra un solo unsub', async () => {
  const { P, meteor, logs } = montar();
  const r = await P.pedir('libraries', [], { mantener: true });
  assert.equal(r.ok, true);
  assert.equal(r.handle.activo, true);
  assert.equal(meteor.llamadas[0].paradas, 0);
  r.handle.detener();
  r.handle.detener();
  assert.equal(r.handle.activo, false);
  assert.equal(meteor.llamadas[0].paradas, 1);
  await P.vaciar();
  assert.equal(logs.filter((l) => l.tipo === 'unsub').length, 1);
});

test('mantener + leer() sin valor: no deja la suscripción abierta', async () => {
  const { P, meteor } = montar();
  const r = await P.pedir('library', ['L'], { mantener: true, leer: () => null, maxReintentos: 0 });
  assert.equal(r.ok, false);
  assert.equal(meteor.llamadas[0].paradas, 1);
});

test('llamadas CONCURRENTES: se serializan y siguen separadas ≥ 1000 ms', async () => {
  const reloj = relojVirtual();
  const { P, meteor } = montar({ reloj });
  const res = await reloj.correr(Promise.all([1, 2, 3, 4, 5].map((i) => P.pedir('libraryNode', [`n${i}`], { leer: () => ({ i }) }))));
  assert.ok(res.every((r) => r.ok));
  const ts = meteor.llamadas.map((l) => l.ts);
  assert.equal(ts.length, 5);
  assert.ok(huecos(ts).every((h) => h >= 1000), `huecos: ${huecos(ts)}`);
});

test('registro por lotes: vuelca cada flushCada entradas y vaciar() lo que queda', async () => {
  const lotes = [];
  const { P } = montar({ registrar: async (l) => { lotes.push(l.map((e) => e.arg)); }, opciones: { flushCada: 3 } });
  for (let i = 0; i < 5; i++) await P.pedir('libraryNode', [`n${i}`], { leer: () => ({}) }); // 5 sub + 5 unsub = 10 entradas
  await P.vaciar();
  assert.deepEqual(lotes.map((l) => l.length), [3, 3, 3, 1]);
  assert.equal(lotes.flat().length, 10);
});

test('si registrar() falla, nada se pierde ni se rompe: se reintenta en el siguiente volcado, sin duplicar', async () => {
  const recibidos = [];
  let fallar = true;
  const { P } = montar({
    registrar: async (lote) => { if (fallar) throw new Error('disco lleno'); recibidos.push(...lote.map((e) => e.arg)); },
    opciones: { flushCada: 2 },
  });
  const r1 = await P.pedir('libraryNode', ['a'], { leer: () => ({}) });
  await P.vaciar();
  assert.equal(r1.ok, true, 'un fallo del registro no rompe la petición');
  assert.deepEqual(recibidos, []);
  fallar = false;
  await P.pedir('libraryNode', ['b'], { leer: () => ({}) });
  await P.vaciar();
  assert.deepEqual(recibidos, ['a', 'a', 'b', 'b'], 'orden conservado y sin duplicados');
});

test('bufferMax: si registrar() no funciona nunca, el buffer no crece sin límite', async () => {
  const { P } = montar({ registrar: async () => { throw new Error('x'); }, opciones: { flushCada: 1000, bufferMax: 5 } });
  for (let i = 0; i < 8; i++) await P.intentar('libraryNode', [`n${i}`]);
  await P.vaciar();
  assert.equal(P.stats().logPerdidas, 3);
});

test('sin registrar (logPeticiones desactivado): todo funciona y no se registra nada', async () => {
  const { P } = montar({ registrar: null });
  const r = await P.pedir('libraryNode', ['x'], { leer: () => ({}) });
  assert.equal(r.ok, true);
  await P.vaciar();
});

test('crearRunId tiene el formato acordado y no se repite', () => {
  const ids = new Set(Array.from({ length: 200 }, crearRunId));
  for (const id of ids) assert.match(id, /^[0-9a-z]+-[0-9a-z]{1,6}$/);
  assert.ok(ids.size > 190);
});

test('compactarError conserva error, reason/message y details', () => {
  assert.deepEqual(compactarError({ error: 'e', reason: 'r', details: { a: 1 } }), { error: 'e', reason: 'r', details: { a: 1 } });
  assert.deepEqual(compactarError({ message: 'solo mensaje' }), { reason: 'solo mensaje' });
  assert.deepEqual(compactarError('texto'), { reason: 'texto' });
  assert.equal(compactarError(null), null);
  assert.equal(compactarError({ reason: 'x'.repeat(500) }).reason.length, 200);
});

test('simulación aleatoria: ≥ 1000 ms entre TODAS las suscripciones, ts del registro = ts real, sin dobles stops', async () => {
  let s = 12345;
  const azar = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const guion = () => {
    const x = azar();
    if (x < 0.15) return { error: LIMITE(1 + Math.floor(azar() * 3)), errorEn: 20 };
    if (x < 0.25) return { error: { error: 'oops', reason: 'raro' }, errorEn: 0 };
    if (x < 0.32) return { listoEn: null };
    return { listoEn: Math.floor(azar() * 300) };
  };
  const { P, meteor, logs } = montar({ guion, opciones: { timeoutMs: 2000, flushCada: 7 } });
  for (let i = 0; i < 150; i++) {
    const nulo = azar() < 0.1;
    await P.pedir('libraryNode', [`n${i}`], { leer: () => (nulo ? null : { i }) });
  }
  await P.vaciar();
  const ts = meteor.llamadas.map((l) => l.ts);
  assert.ok(ts.length >= 150);
  assert.ok(huecos(ts).every((h) => h >= 1000), `hueco mínimo ${Math.min(...huecos(ts))}`);
  assert.deepEqual(logs.filter((l) => l.tipo === 'sub').map((l) => l.ts), ts);
  assert.ok(meteor.llamadas.every((l) => l.paradas <= 1), 'ninguna suscripción detenida dos veces');
});

test('peticiones.js se puede inyectar en la página: sin require ni module', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'export', 'peticiones.js'), 'utf8');
  assert.equal(vm.runInNewContext(`${src}\n;typeof crearPeticiones + typeof crearRunId`, {}), 'functionfunction');
  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /\brequire\s*\(/, 'peticiones.js no puede usar require');
});
