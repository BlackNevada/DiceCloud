// Modo "híbrido" (por defecto): intenta el subárbol con 'descendantLibraryNodes' (1 petición, N nodos) y
// cae a 'libraryNode' para lo que falte (reutiliza modo-nodo).
//
// Estrategia "por subárboles": propuesta original de Boomykiing (script de consola).
// La caída a libraryNode es propia de este modo.
//
// Reglas (ver modo-subarbol.js para el detalle de cada una):
//  - Una raíz hoja no pide subárbol: su 'libraryNode' sale en el fallback.
//  - 'descendantLibraryNodes' no incluye la raíz: si la raíz no llegó con detalle, también sale en el fallback.
//  - "Trae detalle" = algún descendiente tiene claves que su versión del esqueleto no tenía.
//  - Si hay descendientes y ninguno trae detalle, se marca el subárbol como esqueleto y TODOS sus ids van al fallback.
//
// Sin require hacia el exterior de la página: corre concatenado por run-export.js y en Node (tests).
// ctx: { peticiones, C, sink, conc, log, sleep, errores, progreso, estructura, timeoutSubarbolMs }
// Firma unificada (igual que modo-nodo y modo-subarbol): (ctx, libId, raicesPendientes, idsPendientes).

// En Node, los módulos se importan con require; en la página sus funciones están en el scope del IIFE (concatenación).
const _subMod = (typeof module !== 'undefined' && module.exports)
  ? require('./modo-subarbol')
  : { docEnriquecido, leerSubarbol, evaluarSubarbol };
const _nodoModHib = (typeof module !== 'undefined' && module.exports)
  ? require('./modo-nodo')
  : { exportarLibreriaNodo, MOTIVO_LIMITE_AGOTADO };

async function exportarLibreriaHibrido(ctx, libId, raicesPendientes, idsPendientes) {
  const { peticiones, C, sink, log = () => {}, errores = new Map(), progreso, estructura, timeoutSubarbolMs } = ctx;
  const { docEnriquecido, leerSubarbol, evaluarSubarbol } = _subMod;
  const exportarNodo = _nodoModHib.exportarLibreriaNodo;
  const ctxFallback = { ...ctx, errores };
  const avisos = [];

  const raices = (raicesPendientes || []).map((r) => (typeof r === 'string' ? r : r && r._id)).filter(Boolean);

  // Sin raíces: no hay subárbol que pedir; delegar directamente en modo-nodo.
  if (!raices.length) {
    const r = await exportarNodo(ctxFallback, libId, [], idsPendientes || []);
    return { avisos: [...avisos, ...(r.avisos || [])], errores };
  }

  const claves = estructura && estructura.claves;
  const opSubarbol = { errores, ...(timeoutSubarbolMs ? { timeoutMs: timeoutSubarbolMs } : {}) };
  const idsGuardados = new Set();   // _id de docs guardados desde el subárbol
  let huboEsqueleto = false;

  for (let i = 0; i < raices.length; i++) {
    const raizId = raices[i];
    // null = no se conoce la estructura: se pide el subárbol por si acaso
    const hijos = estructura ? (estructura.descendientes.get(raizId) || []) : null;

    if (hijos === null || hijos.length > 0) {
      const r = await peticiones.pedir('descendantLibraryNodes', [raizId], { ...opSubarbol, leer: () => leerSubarbol(C, raizId) });

      if (!r.ok) {
        if (r.motivo === 'too-many-requests') {
          errores.set(_nodoModHib.MOTIVO_LIMITE_AGOTADO, (errores.get(_nodoModHib.MOTIVO_LIMITE_AGOTADO) || 0) + 1);
        }
        // sigue con la siguiente raíz; los ids de esta se resuelven en el fallback
      } else {
        const docs = r.valor || [];
        const ev = evaluarSubarbol(docs, raizId, claves);
        if (ev.descendientes > 0 && !ev.conDetalle) {
          huboEsqueleto = true; // esqueleto: no se guarda nada; el fallback lo resuelve
        } else {
          for (const doc of docs) {
            if (!doc || !doc._id || idsGuardados.has(doc._id)) continue;
            if (doc._id === raizId && !docEnriquecido(doc, claves)) continue; // la raíz sin detalle va al fallback
            await sink.agregar(doc);
            idsGuardados.add(doc._id);
          }
        }
      }
    }
    if (progreso) progreso(i + 1, raices.length);
  }

  if (huboEsqueleto) {
    log('ℹ️ descendantLibraryNodes devolvió solo esqueleto; modo híbrido cae a libraryNode para los nodos que falten');
    avisos.push('subárbol devolvió esqueleto; caída a libraryNode activada (modo híbrido)');
  }

  // Fallback para TODOS los idsPendientes que no se guardaron desde el subárbol.
  // Cubre: raíces (hojas o sin detalle), subárboles esqueleto, subárboles que fallaron y nodos que el subárbol no incluyó.
  const idsFaltan = (idsPendientes || []).filter((id) => !idsGuardados.has(id));
  const r = await exportarNodo(ctxFallback, libId, [], idsFaltan); // cierra el sink también cuando no hay ids
  avisos.push(...(r.avisos || []));
  return { avisos, errores };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportarLibreriaHibrido };
}
