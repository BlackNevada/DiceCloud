const test = require('node:test');
const assert = require('node:assert');
const { auditar } = require('../export/auditoria');

// Entrada de petición (sub) al estilo de peticiones.js
const sub = (ts, extra = {}) => ({ ts, tipo: 'sub', nombre: 'libraryNode', arg: 'n1', ms: 10, res: 'ok', runId: 'r1', hora: 1000 + ts, ...extra });
// Entrada de unsub
const unsub = (ts) => ({ ts, tipo: 'unsub', nombre: 'libraryNode', arg: 'n1', runId: 'r1', hora: 1000 + ts });

test('log con gaps de 1100 ms: sin violaciones', () => {
  const r = auditar([sub(0), sub(1100), sub(2200), sub(3300)]);
  assert.strictEqual(r.total, 4);
  assert.strictEqual(r.minIntervalo, 1100);
  assert.strictEqual(r.maxEnVentana1s, 1);
  assert.deepStrictEqual(r.violaciones, []);
});

test('log con un gap de 900 ms: violación intervalo', () => {
  const r = auditar([sub(0), sub(900), sub(2000)]);
  assert.ok(r.violaciones.some((v) => v.tipo === 'intervalo'));
});

test('3 requests en 500 ms: violación ventana1s', () => {
  const r = auditar([sub(0), sub(200), sub(400)]);
  assert.ok(r.maxEnVentana1s >= 3);
  assert.ok(r.violaciones.some((v) => v.tipo === 'ventana1s'));
});

test('too-many-requests cuenta pero no viola por sí solo', () => {
  const r = auditar([
    sub(0),
    sub(1100, { res: 'limite', esperaMs: 5000 }),
    sub(6200),
  ]);
  assert.strictEqual(r.vecesLimite, 1);
  assert.strictEqual(r.esperaMaxima, 5000);
  assert.deepStrictEqual(r.violaciones, []);
});

test('log vacío: total 0 y sin violaciones', () => {
  const r = auditar([]);
  assert.strictEqual(r.total, 0);
  assert.deepStrictEqual(r.violaciones, []);
});

test('unsubs se informan aparte y no cuentan en total', () => {
  const r = auditar([sub(0), unsub(1100), sub(2200)]);
  assert.strictEqual(r.total, 2);
  assert.strictEqual(r.unsubs, 1);
});

test('tolerancia: un gap de 980 ms (dentro de la tolerancia) no es violación, ni por intervalo ni por ventana', () => {
  const r = auditar([sub(0), sub(980), sub(2000)], { toleranciaMs: 50 });
  assert.deepStrictEqual(r.violaciones, []);
  assert.strictEqual(r.maxEnVentana1s, 2, 'el máximo informado sigue siendo el honesto (ventana de 1000 ms)');
});

test('sin tolerancia, un gap de 980 ms viola por intervalo y por ventana', () => {
  const r = auditar([sub(0), sub(980), sub(2000)], { toleranciaMs: 0 });
  assert.ok(r.violaciones.some((v) => v.tipo === 'intervalo'));
  assert.ok(r.violaciones.some((v) => v.tipo === 'ventana1s'));
});

test('tolerancia: gap de 940 ms sí viola con tolerancia 50', () => {
  const r = auditar([sub(0), sub(940), sub(2000)], { toleranciaMs: 50 });
  assert.ok(r.violaciones.some((v) => v.tipo === 'intervalo'));
});

test('filtra por runId: no mezcla ts de runs distintos', () => {
  const r = auditar([
    sub(0, { runId: 'a' }),
    sub(1100, { runId: 'a' }),
    sub(0, { runId: 'b', hora: 2000 }),   // otro run, ts reiniciado
    sub(1100, { runId: 'b', hora: 3100 }),
  ]);
  // El run más reciente es 'b' (hora mayor). Solo audita 'b': 2 peticiones, gap 1100.
  assert.strictEqual(r.runId, 'b');
  assert.strictEqual(r.total, 2);
  assert.strictEqual(r.minIntervalo, 1100);
});

test('con el log real de Jon\'s (5 entradas): 3 peticiones, 2 unsubs, sin violaciones', () => {
  const reales = [
    { ts: 7163, tipo: 'sub', nombre: 'libraries', ms: 1132, res: 'ok', runId: 'mxifovlj-311pdd', hora: 1796960183666 },
    { ts: 8424, tipo: 'sub', nombre: 'library', arg: '2wuq3G9FM9bJ4sdsu', ms: 153, res: 'ok', runId: 'mxifovlj-311pdd', hora: 1796960184927 },
    { ts: 9438, tipo: 'sub', nombre: 'libraryNodes', arg: '2wuq3G9FM9bJ4sdsu', ms: 344, res: 'ok', runId: 'mxifovlj-311pdd', hora: 1796960185941 },
    { ts: 9799, tipo: 'unsub', nombre: 'library', arg: '2wuq3G9FM9bJ4sdsu', runId: 'mxifovlj-311pdd', hora: 1796960186302 },
    { ts: 9799, tipo: 'unsub', nombre: 'libraryNodes', arg: '2wuq3G9FM9bJ4sdsu', runId: 'mxifovlj-311pdd', hora: 1796960186302 },
  ];
  const r = auditar(reales);
  assert.strictEqual(r.total, 3);
  assert.strictEqual(r.unsubs, 2);
  assert.strictEqual(r.minIntervalo, 1014);
  assert.strictEqual(r.maxEnVentana1s, 1);
  assert.deepStrictEqual(r.violaciones, []);
});