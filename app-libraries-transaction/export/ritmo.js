// Ritmo estricto 1 req/s. Sin require: corre dentro de la página (inyectado por run-export.js)
// y en Node (tests), con ahora() y dormir() inyectados.
//
// Invariante: entre dos llamadas a esperarTurno() deben pasar al menos intervaloMinMs.
// La cola FIFO interna garantiza que, aunque se llame esperarTurno() en paralelo,
// las llamadas se ejecutan EN SERIE y cada una respeta el suelo.
// Jitter SOLO aditivo [0, jitterMaxMs): nunca reduce el gap por debajo del suelo.
// Estado persistible: { intervalo, ultimoReq, bloqueadoHasta, vecesLimite }.

function crearRitmo(opts) {
  const {
    intervaloMinMs = 1000,
    intervaloInicialMs = 1100,
    intervaloMaxMs = 60000,
    jitterMaxMs = 250,
    backoffFactor = 1.5,
    backoffMaxMs = 60000,
    ahora = () => Date.now(),
    dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = opts || {};

  let intervalo = Math.max(intervaloInicialMs, intervaloMinMs);
  let siguienteSlot = 0;       // instante (según ahora()) en que se puede iniciar la próxima petición
  let bloqueadoHasta = 0;      // instante hasta el que el servidor pidió esperar
  let exitosSeguidos = 0;
  let vecesLimite = 0;
  let ultimoReq = 0;

  // Cola FIFO: cada esperarTurno() encadena su ejecución a la anterior.
  // Si una falla, la cola sigue (catch vacío) para no bloquear las siguientes.
  let cola = Promise.resolve();

  function recortar(v) {
    return Math.min(Math.max(v, intervaloMinMs), intervaloMaxMs);
  }

  // Carga estado persistido. Recorta el intervalo al suelo: un estado antiguo con 297 ms
  // NO debe permitir la primera petición por debajo de intervaloMinMs.
  function cargarEstado(estado) {
    if (!estado || typeof estado !== 'object') return;
    if (Number.isFinite(estado.intervalo)) intervalo = recortar(estado.intervalo);
    if (Number.isFinite(estado.ultimoReq)) ultimoReq = estado.ultimoReq;
    if (Number.isFinite(estado.bloqueadoHasta)) bloqueadoHasta = estado.bloqueadoHasta;
    if (Number.isFinite(estado.vecesLimite)) vecesLimite = estado.vecesLimite;
    // Reanudar justo después de un corte no debe permitir una petición inmediata:
    // el próximo turno no puede ser antes de ultimoReq + intervalo.
    if (ultimoReq > 0) siguienteSlot = Math.max(siguienteSlot, ultimoReq + intervalo);
  }

  function estadoActual() {
    return { intervalo, ultimoReq, bloqueadoHasta, vecesLimite };
  }

  // Lógica real del turno. Solo se ejecuta dentro de la cola, nunca en paralelo.
  async function _esperarTurnoReal() {
    const t = ahora();
    const base = Math.max(t, siguienteSlot, bloqueadoHasta);
    const jitter = jitterMaxMs > 0 ? Math.floor(Math.random() * jitterMaxMs) : 0;
    const objetivo = base + jitter;
    if (objetivo > t) await dormir(objetivo - t);
    ultimoReq = ahora();
    siguienteSlot = Math.max(siguienteSlot, ultimoReq + intervalo);
  }

  // Espera hasta que toque. La cola FIFO garantiza serie aunque haya llamadas concurrentes.
  function esperarTurno() {
    const turno = cola.then(() => _esperarTurnoReal());
    cola = turno.catch(() => {});
    return turno;
  }

  // El servidor pidió esperar. Prioridad: error.details.timeToReset (ms) > regex "wait N seconds".
  function alLimite(error) {
    let esperaMs = null;
    if (error && error.details && Number.isFinite(error.details.timeToReset)) {
      esperaMs = error.details.timeToReset;
    } else {
      const texto = (error && (error.reason || error.message || error)) + '';
      const m = /wait (\d+) second/i.exec(texto);
      esperaMs = m ? Number(m[1]) * 1000 : 5000;
    }
    const t = ahora();
    bloqueadoHasta = Math.max(bloqueadoHasta, t + esperaMs + 500);
    intervalo = Math.min(intervalo * backoffFactor, backoffMaxMs);
    intervalo = recortar(intervalo);
    exitosSeguidos = 0;
    vecesLimite++;
    // El próximo turno no puede ser antes de que termine el bloqueo.
    siguienteSlot = Math.max(siguienteSlot, bloqueadoHasta);
  }

  // Éxito: cada 50 éxitos, baja un poco el intervalo, pero nunca por debajo del suelo.
  function alExito() {
    exitosSeguidos++;
    if (exitosSeguidos >= 50) {
      exitosSeguidos = 0;
      intervalo = recortar(intervalo * 0.95);
    }
  }

  return { esperarTurno, alLimite, alExito, cargarEstado, estadoActual };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { crearRitmo };
}