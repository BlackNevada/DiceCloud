// Única puerta a Meteor.subscribe del exportador (Fase 2). Toda suscripción —incluido el catálogo
// 'libraries'— pasa por pedir(): espera su turno en el ritmo (1 req/s), aplica la política común de
// reintentos y deja una entrada en el registro para la auditoría (data/cache/req-log.ndjson).
//
// 1 request = 1 suscripción de Meteor (los mensajes parciales del servidor no cuentan como requests extra).
//
// Como ritmo.js, corre en la página (concatenado por run-export.js) y en Node (tests):
// sin require ni APIs del navegador; todo entra por `deps`.
//
// deps: {
//   meteor,                 // objeto con subscribe(nombre, ...args, { onStop })
//   ritmo,                  // crearRitmo(...) de export/ritmo.js
//   ahora, dormir,          // relojes inyectables (por defecto Date.now / setTimeout)
//   registrar,              // async (lote) => void | null: vuelca entradas de registro (null = sin registro)
//   runId,                  // identificador de esta ejecución (campo runId de cada entrada)
//   opciones,               // sobrescribe PETICIONES_DEFECTOS
// }

const PETICIONES_DEFECTOS = {
  timeoutMs: 20000,      // espera máxima a que una suscripción quede lista
  pollMs: 25,            // cada cuánto se comprueba ready()
  maxReintentos: 2,      // fallos propios (timeout, error, sin documento) antes de rendirse
  maxEsperasLimite: 60,  // veces que se espera un too-many-requests antes de rendirse (no cuentan como fallo)
  flushCada: 10,         // entradas acumuladas antes de volcarlas al registro
  bufferMax: 1000,       // tope del buffer si registrar() falla repetidamente
};

// Identificador de ejecución: base36 del instante + sufijo aleatorio.
function crearRunId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

// Forma compacta y serializable de un error de Meteor. Se guarda entera (incluido details)
// para aprender cómo es realmente el límite del servidor.
function compactarError(e) {
  if (e === null || e === undefined) return null;
  if (typeof e === 'string') return { reason: e.slice(0, 200) };
  const o = {};
  if (e.error !== undefined) o.error = e.error;
  const razon = e.reason !== undefined ? e.reason : e.message;
  if (razon !== undefined) o.reason = String(razon).slice(0, 200);
  if (e.details !== undefined) o.details = e.details;
  return o;
}

function crearPeticiones(deps) {
  const { meteor, ritmo } = deps;
  const ahora = deps.ahora || (() => Date.now());
  const dormir = deps.dormir || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const registrar = deps.registrar || null;
  const runId = deps.runId === undefined ? null : deps.runId;
  const cfg = { ...PETICIONES_DEFECTOS, ...(deps.opciones || {}) };

  const cont = { sub: 0, unsub: 0, ok: 0, limites: 0, errores: 0, timeouts: 0, sinDocumento: 0, logPerdidas: 0 };
  const anotar = (mapa, clave) => { if (mapa) mapa.set(clave, (mapa.get(clave) || 0) + 1); };
  const resumenArg = (args) => (typeof args[0] === 'string' ? args[0].slice(0, 32) : undefined);

  // ---- Exclusión mutua: nunca hay más de 1 petición en vuelo ----
  // ritmo.esperarTurno() no es seguro si dos llamadas lo ejecutan a la vez (ambas leen el mismo slot),
  // así que los intentos se encadenan aquí. La exclusión cubre desde pedir turno hasta que la suscripción
  // queda lista, falla o vence; no cubre las pausas entre reintentos ni la lectura de datos.
  let cola = Promise.resolve();
  const exclusivo = (fn) => {
    const p = cola.then(fn);
    cola = p.catch(() => {});
    return p;
  };

  // ---- Registro (se vuelca por lotes a través de deps.registrar) ----
  let buffer = [];
  let volcando = Promise.resolve();
  const volcarAhora = async () => {
    if (!registrar || !buffer.length) return;
    const lote = buffer;
    buffer = [];
    try {
      await registrar(lote);
    } catch {
      buffer = lote.concat(buffer); // se reintenta en el siguiente volcado; el registro nunca rompe la exportación
      if (buffer.length > cfg.bufferMax) {
        cont.logPerdidas += buffer.length - cfg.bufferMax;
        buffer = buffer.slice(buffer.length - cfg.bufferMax);
      }
    }
  };
  const vaciar = () => { volcando = volcando.then(volcarAhora); return volcando; };
  const apuntar = (entrada) => {
    if (!registrar) return;
    if (runId !== null) entrada.runId = runId;
    buffer.push(entrada);
    if (buffer.length >= cfg.flushCada || entrada.res === 'limite' || entrada.res === 'error') vaciar();
  };

  // ---- Suscripciones ----
  function crearHandle(nombre, args, sub) {
    let activo = true;
    return {
      nombre, sub,
      get activo() { return activo; },
      detener() {
        if (!activo) return;
        activo = false;
        sub.stop();
        cont.unsub++;
        apuntar({ ts: ahora(), tipo: 'unsub', nombre, arg: resumenArg(args) });
      },
    };
  }

  // Un intento. Devuelve { res: 'ok' | 'limite' | 'error' | 'timeout', handle?, error?, esperaMs?, motivo? }
  function intentar(nombre, args = [], op = {}) {
    const timeoutMs = op.timeoutMs !== undefined ? op.timeoutMs : cfg.timeoutMs;
    return exclusivo(async () => {
      await ritmo.esperarTurno();
      const ts = ahora();
      let error = null;
      const sub = meteor.subscribe(nombre, ...args, { onStop: (e) => { if (e) error = e; } });
      cont.sub++;
      const t0 = ahora();
      while (!sub.ready() && !error && ahora() - t0 < timeoutMs) await dormir(cfg.pollMs);
      const base = { ts, tipo: 'sub', nombre, arg: resumenArg(args), ms: ahora() - t0 };

      if (sub.ready()) {
        cont.ok++;
        apuntar({ ...base, res: 'ok' });
        return { res: 'ok', handle: crearHandle(nombre, args, sub) };
      }
      if (error) {
        sub.stop(); // el servidor ya la cerró; no se cuenta como unsub propio
        if (error.error === 'too-many-requests') {
          ritmo.alLimite(error);
          const esperaMs = Math.max(0, ritmo.estadoActual().bloqueadoHasta - ahora());
          cont.limites++;
          apuntar({ ...base, res: 'limite', esperaMs, err: compactarError(error) });
          return { res: 'limite', error, esperaMs };
        }
        cont.errores++;
        const motivo = `${error.error ?? ''} ${error.reason ?? error.message ?? ''}`.trim() || 'error';
        apuntar({ ...base, res: 'error', err: compactarError(error) });
        return { res: 'error', error, motivo };
      }
      cont.timeouts++;
      sub.stop();
      cont.unsub++;
      apuntar({ ...base, res: 'timeout' });
      apuntar({ ts: ahora(), tipo: 'unsub', nombre, arg: resumenArg(args) });
      return { res: 'timeout', motivo: 'timeout' };
    });
  }

  // Política común de reintentos:
  //   - too-many-requests: espera lo que pide el servidor (lo gestiona el ritmo) y repite; NO cuenta como fallo
  //   - timeout, error o "sin documento" (leer() devuelve null/undefined): cuenta como fallo, con pausa de 500 ms × fallos
  // op.leer      → se llama cuando la suscripción queda lista; su valor es el resultado
  // op.mantener  → true: no se detiene la suscripción y se devuelve su handle (listas que se usan un rato)
  // op.errores   → Map opcional donde se acumulan los motivos de fallo
  // Devuelve { ok, valor?, handle?, intentos, limites, motivo? }
  async function pedir(nombre, args = [], op = {}) {
    const maxReintentos = op.maxReintentos !== undefined ? op.maxReintentos : cfg.maxReintentos;
    const maxEsperasLimite = op.maxEsperasLimite !== undefined ? op.maxEsperasLimite : cfg.maxEsperasLimite;
    let fallos = 0, esperasLimite = 0, intentos = 0, motivo = null;

    while (fallos <= maxReintentos && esperasLimite <= maxEsperasLimite) {
      intentos++;
      const r = await intentar(nombre, args, op);

      if (r.res === 'ok') {
        if (!op.leer) {
          ritmo.alExito();
          if (!op.mantener) r.handle.detener();
          return { ok: true, handle: op.mantener ? r.handle : null, intentos, limites: esperasLimite };
        }
        const valor = op.leer();
        const hayValor = valor !== null && valor !== undefined;
        if (!op.mantener || !hayValor) r.handle.detener();
        if (hayValor) {
          ritmo.alExito();
          return { ok: true, valor, handle: op.mantener ? r.handle : null, intentos, limites: esperasLimite };
        }
        cont.sinDocumento++;
        motivo = 'lista pero sin documento';
        anotar(op.errores, motivo);
        fallos++;
        continue;
      }
      if (r.res === 'limite') { esperasLimite++; continue; }

      motivo = r.motivo;
      anotar(op.errores, motivo);
      fallos++;
      await dormir(500 * fallos);
    }
    return {
      ok: false,
      motivo: motivo || (esperasLimite > maxEsperasLimite ? 'too-many-requests' : 'error'),
      intentos,
      limites: esperasLimite,
    };
  }

  return { pedir, intentar, vaciar, stats: () => ({ ...cont }) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { crearPeticiones, crearRunId, compactarError, PETICIONES_DEFECTOS };
}
