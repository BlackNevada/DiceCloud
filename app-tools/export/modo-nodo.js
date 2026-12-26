// Modo "nodo": descarga cada nodo del esqueleto con 'libraryNode', uno a uno, a 1 req/s.
// Es la pieza base: modo-subarbol lo usa para las raíces y modo-hibrido para los nodos que falten tras el subárbol.
//
// FIRMA UNIFICADA (igual que modo-subarbol y modo-hibrido): (ctx, libId, raicesPendientes, idsPendientes).
// Este modo IGNORA raicesPendientes: solo usa idsPendientes.
//
// Sin require: corre dentro de la página (concatenado por run-export.js) y en Node (tests).
// ctx: { peticiones, C, sink, conc, log, sleep, errores, progreso }

const MOTIVO_LIMITE_AGOTADO = 'too-many-requests (se agotaron las esperas)';

// Documento completo de UN nodo ('libraryNode'). Devuelve el doc o null. Reintentos y límites: peticiones.pedir().
async function traerNodoDoc(ctx, id) {
  const { peticiones, C } = ctx;
  const errores = ctx.errores || new Map();
  // findOne devuelve una copia: sobrevive al stop() de la suscripción.
  const r = await peticiones.pedir('libraryNode', [id], { leer: () => C.libraryNodes.findOne(id), errores });
  if (r.ok) return r.valor;
  if (r.motivo === 'too-many-requests') errores.set(MOTIVO_LIMITE_AGOTADO, (errores.get(MOTIVO_LIMITE_AGOTADO) || 0) + 1);
  return null;
}

async function exportarLibreriaNodo(ctx, libId, raicesPendientes, idsPendientes) {
  const { sink, conc = 1, log = () => {}, errores = new Map(), progreso } = ctx;
  const ctxNodo = { ...ctx, errores };
  const avisos = [];

  const pendientes = idsPendientes || [];

  const pool = async (items, fn, n) => {
    let siguiente = 0, hechos = 0, abortado = false;
    const worker = async () => {
      while (!abortado) {
        const i = siguiente++;
        if (i >= items.length) return;
        try {
          await fn(items[i]);
        } catch (e) {
          abortado = true;
          throw e;
        }
        hechos++;
        if (progreso && (hechos % 200 === 0 || hechos === items.length)) progreso(hechos, items.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  };

  await pool(pendientes, async (id) => {
    const doc = await traerNodoDoc(ctxNodo, id);
    if (doc) await sink.agregar(doc);
  }, conc);

  // Siempre se cierra el sink, aunque no haya pendientes.
  await sink.cerrar();

  if (errores.size) {
    log(`   Motivos de fallo: ${JSON.stringify([...errores])}`);
  }

  return { avisos, errores };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportarLibreriaNodo, traerNodoDoc, MOTIVO_LIMITE_AGOTADO };
}
