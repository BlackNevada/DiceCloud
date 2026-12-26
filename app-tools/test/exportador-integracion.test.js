// Integración del exportador SIN Firefox: ejecuta el script real que inyecta run-export.js
// (ritmo.js + peticiones.js + browser-export.js en un IIFE) dentro de una "página" simulada:
// Meteor falso, reloj virtual y las funciones window.__dc_* que normalmente expone Playwright.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const runExport = require('../export/run-export');

const T0 = 5_000; // performance.now() inicial de la página simulada
const huecos = (xs) => xs.slice(1).map((x, i) => x - xs[i]);

// ---------- Página simulada ----------
function crearPagina({ libs = [], nodos = {}, colecciones = [], guion = () => ({ listoEn: 0 }), cacheados = [], fallos = {} } = {}) {
  // Reloj virtual: setTimeout queda pendiente hasta que correr() avanza el tiempo
  let t = T0;
  const pend = [];
  const setTimeoutVirtual = (fn, ms) => { pend.push({ fin: t + (ms || 0), fn }); return pend.length; };
  async function correr(promesa) {
    let listo = false, valor, fallo;
    promesa.then((v) => { listo = true; valor = v; }, (e) => { listo = true; fallo = e; });
    while (!listo) {
      await new Promise((r) => setImmediate(r));
      if (listo) break;
      pend.sort((a, b) => a.fin - b.fin);
      const p = pend.shift();
      if (p) { t = Math.max(t, p.fin); p.fn(); }
    }
    if (fallo) throw fallo;
    return valor;
  }

  // Datos: el esqueleto de cada nodo es parcial; 'full' aparece cuando su suscripción 'libraryNode' queda lista
  const docsLib = libs.map((l) => ({ ...l }));
  const docsNodos = [];
  for (const [libId, lista] of Object.entries(nodos)) {
    for (const n of lista) docsNodos.push({ _id: n._id, type: n.type || 'folder', name: n.name || n._id, ancestors: [{ id: libId, collection: 'libraries' }], ...(n.extra || {}) });
  }
  const clonar = (d) => (d === undefined ? undefined : JSON.parse(JSON.stringify(d)));
  const filtro = (sel) => (d) => !sel || Object.entries(sel).every(([k, v]) => (k === 'ancestors.id' ? (d.ancestors || []).some((a) => a.id === v) : d[k] === v));
  const coleccion = (docs) => ({
    find: (sel) => ({ fetch: () => docs.filter(filtro(sel)).map(clonar) }),
    findOne: (sel) => clonar(typeof sel === 'string' ? docs.find((d) => d._id === sel) : docs.find(filtro(sel))),
  });
  const C = { libraries: coleccion(docsLib), libraryNodes: coleccion(docsNodos), libraryCollections: coleccion(colecciones) };

  // Meteor falso
  const llamadas = [];
  const Meteor = {
    connection: { _mongo_livedata_collections: C },
    subscribe(nombre, ...resto) {
      const opts = resto[resto.length - 1];
      const args = resto.slice(0, -1);
      const nNombre = llamadas.filter((l) => l.nombre === nombre).length;
      const comp = guion(nombre, args, nNombre, llamadas.length) || { listoEn: 0 };
      const l = { nombre, args, ts: t, paradas: 0 };
      llamadas.push(l);
      let fallado = false;
      return {
        ready() {
          if (l.paradas) return false;
          const dt = t - l.ts;
          if (comp.error) {
            if (!fallado && dt >= (comp.errorEn ?? 0)) { fallado = true; opts.onStop(comp.error); }
            return false;
          }
          const lista = comp.listoEn !== null && comp.listoEn !== undefined && dt >= comp.listoEn;
          if (lista && nombre === 'libraryNode') { const d = docsNodos.find((x) => x._id === args[0]); if (d) d.full = true; }
          return lista;
        },
        stop() { l.paradas++; },
      };
    },
  };

  // window.__dc_* (lo que en producción expone Playwright)
  const reg = { colecciones: [], esqueletos: [], detalles: [], finalizar: [], ritmo: [], reqlog: [], reqlogLotes: 0 };
  const entregados = new Set(cacheados);
  const window = {
    __dc_colecciones: async (c) => { reg.colecciones.push(c); },
    __dc_cacheados: async () => [...entregados],
    __dc_esqueleto: async (libId, lib, nodes) => { reg.esqueletos.push({ libId, n: nodes.length }); return [...entregados]; },
    __dc_detalles: async (libId, docs) => {
      if (fallos.detalles) throw new Error(fallos.detalles);
      reg.detalles.push(...docs); docs.forEach((d) => entregados.add(d._id));
    },
    __dc_finalizar: async (libId) => {
      const total = (nodos[libId] || []).length;
      const conDetalle = (nodos[libId] || []).filter((n) => entregados.has(n._id)).length;
      reg.finalizar.push(libId);
      return { nodos: total, references: 0, refsSinDestino: 0, sinDetalle: total - conDetalle, archivo: total === conDetalle ? `${libId}.json` : null };
    },
    __dc_ritmo: async (estado) => { reg.ritmo.push(estado); },
    __dc_reqlog: async (lote) => { reg.reqlogLotes++; reg.reqlog.push(...(Array.isArray(lote) ? lote : [lote])); },
  };

  const salidaConsola = [];
  const contexto = vm.createContext({
    window, Meteor,
    performance: { now: () => t },
    setTimeout: setTimeoutVirtual,
    console: { log: (...a) => salidaConsola.push(a.join(' ')), warn() {}, error() {} },
  });
  // Misma forma de inyección que sesion.inyectar()
  vm.runInContext(`(() => { ${runExport.construirScript()}\n})()`, contexto);

  const opcionesBase = {
    nodeTimeoutMs: 20000, maxReintentos: 2, maxEsperasLimite: 60, listWaitMs: 30000, pauseMs: 10, flushCada: 50, conc: 1,
    ritmo: { intervaloMinMs: 1000, intervaloInicialMs: 1100, intervaloMaxMs: 60000, jitterMaxMs: 0, backoffFactor: 1.5, backoffMaxMs: 60000 },
    ritmoEstado: {}, runId: 'run-int', logPeticiones: true,
    ids: [], nombres: [], coleccion: null, todas: false, referenciadas: false, contar: false, guardarColecciones: true,
  };
  const ejecutar = (o = {}) => correr(window.__dcExport({ ...opcionesBase, ...o, ritmo: { ...opcionesBase.ritmo, ...(o.ritmo || {}) } }));
  return { ejecutar, correr, llamadas, reg, salidaConsola, window };
}

const L1 = { _id: 'L1', name: 'Libreria Uno' };
const nodosL1 = { L1: ['n1', 'n2', 'n3', 'n4', 'n5'].map((id) => ({ _id: id })) };

// ---------- Tests ----------
test('descarga completa: todas las suscripciones separadas ≥ 1000 ms y todas registradas', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  const r = await p.ejecutar({ ids: ['L1'] });

  assert.equal(r.error, undefined);
  assert.equal(r.resumen.length, 1);
  assert.equal(r.resumen[0].nodos, 5);
  assert.equal(r.resumen[0].sinDetalle, 0);

  assert.deepEqual(p.llamadas.map((l) => l.nombre),
    ['libraries', 'library', 'libraryNodes', 'libraryNode', 'libraryNode', 'libraryNode', 'libraryNode', 'libraryNode']);
  assert.ok(huecos(p.llamadas.map((l) => l.ts)).every((h) => h >= 1000), `huecos: ${huecos(p.llamadas.map((l) => l.ts))}`);

  // Detalle completo entregado a Node
  assert.deepEqual(p.reg.detalles.map((d) => d._id).sort(), ['n1', 'n2', 'n3', 'n4', 'n5']);
  assert.ok(p.reg.detalles.every((d) => d.full === true));

  // Cada Meteor.subscribe tiene su entrada 'sub' en el registro, con runId y hora real
  const subs = p.reg.reqlog.filter((e) => e.tipo === 'sub');
  assert.equal(subs.length, p.llamadas.length);
  assert.deepEqual(subs.map((e) => e.ts), p.llamadas.map((l) => l.ts));
  assert.ok(p.reg.reqlog.every((e) => e.runId === 'run-int'));
  assert.ok(p.reg.reqlog.every((e) => Number.isFinite(e.hora) && Math.abs(e.hora - Date.now()) < 24 * 3600 * 1000));

  // library y libraryNodes se sueltan al terminar; el catálogo NO (puede ser la suscripción de la propia página)
  assert.equal(p.llamadas[0].paradas, 0, 'el catálogo no se detiene');
  assert.equal(p.llamadas[1].paradas, 1);
  assert.equal(p.llamadas[2].paradas, 1);
  assert.ok(p.llamadas.slice(3).every((l) => l.paradas === 1));

  // Estado del ritmo guardado (entre librerías y al final) con el intervalo ≥ suelo
  assert.ok(p.reg.ritmo.length >= 2);
  assert.ok(p.reg.ritmo.every((e) => typeof e === 'object' && e.intervalo >= 1000));
  assert.ok(r.intervalo >= 1000);
  assert.equal(r.vecesLimite, 0);
});

test('--contar: solo catálogo + library + libraryNodes, sin descargar detalle ni tocar disco', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  const r = await p.ejecutar({ ids: ['L1'], contar: true });
  assert.deepEqual(p.llamadas.map((l) => l.nombre), ['libraries', 'library', 'libraryNodes']);
  assert.equal(r.resumen[0].nodos, 5);
  assert.equal(r.resumen[0].sinDetalle, 5);
  assert.match(r.resumen[0].avisos, /min al ritmo actual/);
  assert.equal(p.reg.esqueletos.length, 0);
  assert.equal(p.reg.detalles.length, 0);
  assert.equal(p.reg.finalizar.length, 0);
  assert.ok(p.reg.ritmo.length >= 1, 'el estado del ritmo se guarda también tras --contar');
  assert.ok(huecos(p.llamadas.map((l) => l.ts)).every((h) => h >= 1000));
  assert.equal(p.reg.reqlog.filter((e) => e.tipo === 'sub').length, 3);
});

test('un too-many-requests durante la descarga: se espera, se reintenta y no se pierde ningún nodo', async () => {
  const guion = (nombre, args, nNombre) => (nombre === 'libraryNode' && args[0] === 'n3' && nNombre <= 2 && !guion.hecho
    ? ((guion.hecho = true), { error: { error: 'too-many-requests', reason: 'Error, too many requests. You must wait 3 seconds before trying again.' }, errorEn: 20 })
    : { listoEn: 0 });
  const p = crearPagina({ libs: [L1], nodos: nodosL1, guion });
  const r = await p.ejecutar({ ids: ['L1'] });

  assert.equal(r.vecesLimite, 1);
  assert.equal(p.reg.detalles.length, 5, 'se entregaron los 5 nodos');
  const ts = p.llamadas.map((l) => l.ts);
  assert.ok(huecos(ts).every((h) => h >= 1000), `huecos: ${huecos(ts)}`);
  const i = p.llamadas.findIndex((l, k) => l.nombre === 'libraryNode' && l.args[0] === 'n3' && k > 0);
  const reintento = p.llamadas.findIndex((l, k) => k > i && l.args[0] === 'n3');
  assert.ok(ts[reintento] - ts[i] >= 3500, `el reintento llegó ${ts[reintento] - ts[i]} ms después del límite`);
  const lim = p.reg.reqlog.find((e) => e.res === 'limite');
  assert.ok(lim && lim.esperaMs >= 3000 && lim.err.error === 'too-many-requests');
});

test('reanuda desde la caché: solo se piden los nodos sin detalle', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1, cacheados: ['n1', 'n2'] });
  const r = await p.ejecutar({ ids: ['L1'] });
  const pedidos = p.llamadas.filter((l) => l.nombre === 'libraryNode').map((l) => l.args[0]);
  assert.deepEqual(pedidos, ['n3', 'n4', 'n5']);
  assert.equal(r.resumen[0].sinDetalle, 0);
});

test('un estado antiguo con intervalo 297 no permite ir por debajo de 1000 ms', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  const r = await p.ejecutar({ ids: ['L1'], ritmoEstado: { intervalo: 297 } });
  assert.ok(huecos(p.llamadas.map((l) => l.ts)).every((h) => h >= 1000));
  assert.ok(r.intervalo >= 1000);
  assert.ok(p.reg.ritmo.every((e) => e.intervalo >= 1000));
});

test('un intervalo guardado MAYOR que el suelo sí se respeta (el estado se carga de verdad)', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  await p.ejecutar({ ids: ['L1'], ritmoEstado: { intervalo: 2500 } });
  const h = huecos(p.llamadas.map((l) => l.ts));
  assert.ok(h.every((x) => x >= 2500), `huecos: ${h}`);
});

test('catálogo no disponible: devuelve error, no baja nada y aun así guarda registro y estado', async () => {
  const guion = (nombre) => (nombre === 'libraries' ? { listoEn: null } : { listoEn: 0 });
  const p = crearPagina({ libs: [L1], nodos: nodosL1, guion });
  const r = await p.ejecutar({ ids: ['L1'], listWaitMs: 2000 });
  assert.match(r.error, /catalogoNoDisponible/);
  assert.equal(p.llamadas.length, 3, 'el catálogo se intentó 3 veces (maxReintentos 2)');
  assert.ok(huecos(p.llamadas.map((l) => l.ts)).every((h) => h >= 1000));
  assert.equal(p.reg.esqueletos.length, 0);
  assert.ok(p.reg.reqlog.some((e) => e.res === 'timeout'), 'los timeouts quedan registrados');
  assert.ok(p.reg.ritmo.length >= 1, 'el estado del ritmo se guarda aunque falle');
});

test('si falla la escritura a disco, el error se propaga pero el registro y el estado se guardan igual', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1, fallos: { detalles: 'disco lleno' } });
  await assert.rejects(() => p.ejecutar({ ids: ['L1'], flushCada: 2 }), /disco lleno/);
  assert.ok(p.reg.reqlog.length > 0, 'las entradas ya hechas no se pierden');
  assert.ok(p.reg.ritmo.length >= 1);
});

test('logPeticiones: false → no se escribe registro, pero todo funciona', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  const r = await p.ejecutar({ ids: ['L1'], logPeticiones: false });
  assert.equal(r.resumen[0].sinDetalle, 0);
  assert.equal(p.reg.reqlog.length, 0);
});

test('la selección sigue igual: --nombre, --coleccion y librería inexistente', async () => {
  const L2 = { _id: 'L2', name: 'Libreria Dos' };
  const nodos = { ...nodosL1, L2: [{ _id: 'm1' }] };
  const colecciones = [{ _id: 'C1', name: 'Mi Coleccion', libraries: ['L2'] }];
  const p = crearPagina({ libs: [L1, L2], nodos, colecciones });
  const r = await p.ejecutar({ nombres: ['Libreria Uno'], coleccion: 'coleccion', ids: ['NOEXISTE'], contar: true });
  assert.deepEqual(r.resumen.map((x) => x.librería).sort(), ['Libreria Dos', 'Libreria Uno', 'NOEXISTE']);
  assert.equal(r.resumen.find((x) => x.librería === 'NOEXISTE').avisos, 'no encontrada');
  assert.equal(p.reg.colecciones[0].length, 1, 'las colecciones se guardan');
});

test('sin selección: devuelve el mismo error de siempre', async () => {
  const p = crearPagina({ libs: [L1], nodos: nodosL1 });
  const r = await p.ejecutar({});
  assert.match(r.error, /nada que exportar/);
});

test('browser-export.js no llama a Meteor.subscribe directamente', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'export', 'browser-export.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /Meteor\.subscribe\s*\(/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
});

test('construirScript concatena ritmo, peticiones y browser-export en ese orden', () => {
  const s = runExport.construirScript();
  const i = (txt) => s.indexOf(txt);
  assert.ok(i('function crearRitmo') >= 0 && i('function crearPeticiones') > i('function crearRitmo') && i('window.__dcExport') > i('function crearPeticiones'));
});

test('run-export: se puede importar sin lanzar nada y expone sus utilidades', () => {
  assert.deepEqual(Object.keys(runExport).sort(), ['construirScript', 'estadoParaRitmo', 'leerArgs', 'nuevoRunId', 'rutaLogPeticiones']);
});

test('estadoParaRitmo solo deja pasar el intervalo (ultimoReq/bloqueadoHasta/vecesLimite son de otra ejecución)', () => {
  assert.deepEqual(runExport.estadoParaRitmo({ intervalo: 297, ultimoReq: 123456, bloqueadoHasta: 999999, vecesLimite: 7 }), { intervalo: 297 });
  assert.deepEqual(runExport.estadoParaRitmo({}), {});
  assert.deepEqual(runExport.estadoParaRitmo(null), {});
  assert.deepEqual(runExport.estadoParaRitmo({ intervalo: 'x' }), {});
});

test('rutaLogPeticiones respeta DATA_DIR, rutas absolutas y rutas relativas a la raíz', () => {
  const base = { paths: { root: '/proy', data: '/otro/datos' }, exportador: {} };
  assert.equal(runExport.rutaLogPeticiones({ ...base, exportador: { rutaLog: 'data/cache/req-log.ndjson' } }), path.join('/otro/datos', 'cache/req-log.ndjson'));
  assert.equal(runExport.rutaLogPeticiones({ ...base, exportador: { rutaLog: '/abs/log.ndjson' } }), '/abs/log.ndjson');
  assert.equal(runExport.rutaLogPeticiones({ ...base, exportador: { rutaLog: 'logs/req.ndjson' } }), path.resolve('/proy', 'logs/req.ndjson'));
});

test('nuevoRunId tiene el formato acordado', () => {
  assert.match(runExport.nuevoRunId(), /^[0-9a-z]+-[0-9a-z]{1,6}$/);
});

test('leerArgs conserva todas las opciones de selección', () => {
  const a = runExport.leerArgs(['node', 'x', '--ids=a,b', '--nombre=Foo Bar', '--coleccion=2024', '--tanda=srd', '--todas', '--referenciadas', '--contar', '--rehacer', '--sin-colecciones', '--lang=en']);
  assert.deepEqual(a.ids, ['a', 'b']);
  assert.deepEqual(a.nombres, ['Foo Bar']);
  assert.equal(a.coleccion, '2024');
  assert.deepEqual(a.tandas, ['srd']);
  assert.ok(a.todas && a.referenciadas && a.contar && a.rehacer && a.sinColecciones);
});
