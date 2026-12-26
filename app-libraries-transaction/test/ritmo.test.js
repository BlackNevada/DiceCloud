const test = require('node:test');
const assert = require('node:assert');
const { crearRitmo } = require('../export/ritmo');

// Reloj falso: ahora() devuelve t; dormir(ms) avanza t y resuelve.
function relojFalso(inicial = 0) {
  let t = inicial;
  return {
    ahora: () => t,
    dormir: async (ms) => { t += ms; },
    avanzar: (ms) => { t += ms; },
    t: () => t,
  };
}

const OPTS = {
  intervaloMinMs: 1000,
  intervaloInicialMs: 1100,
  intervaloMaxMs: 60000,
  jitterMaxMs: 0,
  backoffFactor: 1.5,
  backoffMaxMs: 60000,
};

test('nunca menos de intervaloMinMs entre inicios (10 turnos)', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  const inicios = [];
  for (let i = 0; i < 10; i++) {
    await r.esperarTurno();
    inicios.push(reloj.t());
  }
  for (let i = 1; i < inicios.length; i++) {
    assert.ok(inicios[i] - inicios[i - 1] >= 1000, `gap ${i}: ${inicios[i] - inicios[i - 1]}`);
  }
});

test('estado antiguo con intervalo 297 se recorta a 1000 al cargar', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  r.cargarEstado({ intervalo: 297 });
  assert.strictEqual(r.estadoActual().intervalo, 1000);
  await r.esperarTurno();
  const t1 = reloj.t();
  await r.esperarTurno();
  assert.ok(reloj.t() - t1 >= 1000);
});

test('alLimite con "wait 5 seconds" bloquea ≥ 5500 ms e intervalo ×1.5', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  const antes = r.estadoActual().intervalo;
  r.alLimite('too-many-requests wait 5 seconds');
  const e = r.estadoActual();
  assert.ok(e.bloqueadoHasta >= reloj.t() + 5500, `bloqueadoHasta=${e.bloqueadoHasta}`);
  assert.ok(e.intervalo >= antes * 1.5 - 1, `intervalo=${e.intervalo}`);
  assert.strictEqual(e.vecesLimite, 1);
});

test('alLimite con details.timeToReset usa ese valor', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  r.alLimite({ details: { timeToReset: 3000 } });
  assert.ok(r.estadoActual().bloqueadoHasta >= reloj.t() + 3500);
});

test('alLimite sin detalles usa 5000 ms por defecto', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  r.alLimite('error raro');
  assert.ok(r.estadoActual().bloqueadoHasta >= reloj.t() + 5500);
});

test('esperarTurno respeta bloqueadoHasta tras alLimite', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  r.alLimite('wait 3 seconds');
  const t0 = reloj.t();
  await r.esperarTurno();
  assert.ok(reloj.t() - t0 >= 3500, `esperó ${reloj.t() - t0}`);
});

test('jitter aditivo dentro de [0, jitterMaxMs) y no baja del suelo', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, jitterMaxMs: 250, ahora: reloj.ahora, dormir: reloj.dormir });
  const inicios = [];
  for (let i = 0; i < 20; i++) {
    await r.esperarTurno();
    inicios.push(reloj.t());
  }
  for (let i = 1; i < inicios.length; i++) {
    const gap = inicios[i] - inicios[i - 1];
    assert.ok(gap >= 1000, `gap ${i} < 1000: ${gap}`);
    assert.ok(gap <= 1100 + 250 + 5, `gap ${i} demasiado grande: ${gap}`);
  }
});

test('alExito repetido no baja de intervaloMinMs', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, intervaloInicialMs: 1100, ahora: reloj.ahora, dormir: reloj.dormir });
  for (let i = 0; i < 500; i++) r.alExito();
  assert.ok(r.estadoActual().intervalo >= 1000);
});

test('dormir() se llama con el valor correcto (no solo el estado final)', async () => {
  const llamadas = [];
  let t = 0;
  const ahora = () => t;
  const dormir = async (ms) => { llamadas.push(ms); t += ms; };
  const r = crearRitmo({ ...OPTS, jitterMaxMs: 0, ahora, dormir });
  await r.esperarTurno();
  assert.strictEqual(llamadas.length, 0, 'primer turno no debe dormir');
  await r.esperarTurno();
  assert.strictEqual(llamadas.length, 1);
  assert.ok(llamadas[0] >= 1000, `durmió ${llamadas[0]}`);
});

test('estadoActual es serializable y cargable', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  await r.esperarTurno();
  r.alExito();
  const e = r.estadoActual();
  const copia = JSON.parse(JSON.stringify(e));
  const r2 = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  r2.cargarEstado(copia);
  assert.strictEqual(r2.estadoActual().intervalo, e.intervalo);
  assert.strictEqual(r2.estadoActual().ultimoReq, e.ultimoReq);
});

test('concurrencia: 10 esperarTurno() en paralelo se ejecutan en serie y respetan el suelo', async () => {
  const reloj = relojFalso();
  const r = crearRitmo({ ...OPTS, ahora: reloj.ahora, dormir: reloj.dormir });
  const inicios = [];
  const promesas = Array.from({ length: 10 }, () =>
    r.esperarTurno().then(() => inicios.push(reloj.t()))
  );
  await Promise.all(promesas);
  assert.strictEqual(inicios.length, 10);
  assert.strictEqual(inicios[0], 0, 'el primero no debe esperar');
  for (let i = 1; i < inicios.length; i++) {
    const gap = inicios[i] - inicios[i - 1];
    assert.ok(gap >= 1000, `gap concurrente ${i}: ${gap}`);
  }
  const unicos = new Set(inicios);
  assert.strictEqual(unicos.size, inicios.length, 'todos los inicios deben ser en instantes distintos');
});