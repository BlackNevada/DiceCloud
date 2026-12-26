// Modo "subárbol": pide el subárbol completo de cada raíz con 'descendantLibraryNodes'
// (1 petición, N nodos) en vez de nodo a nodo.
//
// Estrategia "por subárboles": propuesta original de Boomykiing (script de consola).
//
// Reglas (todas verificables con test/modos-minimongo.test.js):
//  - 'descendantLibraryNodes' publica los DESCENDIENTES de la raíz, no la raíz misma (el script original pedía
//    también 'libraryNode' para cada raíz). Por eso la raíz se lee aparte (leerSubarbol) y, si no llegó con
//    detalle, se pide con 'libraryNode': 1 petición por raíz, nunca una por descendiente.
//  - Una raíz HOJA (sin descendientes en el esqueleto) no pide subárbol: solo su 'libraryNode'.
//  - "Trae detalle" = algún documento tiene claves que su versión del ESQUELETO no tenía (docEnriquecido).
//    El minimongo mezcla el esqueleto con lo que publique cada suscripción, así que mirar solo si hay texto
//    (description/summary/ref) daba falsos positivos y falsos negativos.
//  - Si hay descendientes y ninguno trae detalle, NO se cae a 'libraryNode' por descendiente (para eso está
//    el modo 'hibrido'): se avisa y la librería queda incompleta.
//
// Sin require hacia el exterior de la página: corre concatenado por run-export.js y en Node (tests).
// ctx: { peticiones, C, sink, log, errores, progreso, estructura, timeoutSubarbolMs }
//   estructura = analizarEsqueleto(esqueleto, libId): instantánea del esqueleto antes de pedir nada.

// En Node, modo-nodo se importa con require; en la página sus funciones están en el scope del IIFE (concatenación).
const _nodoMod = (typeof module !== 'undefined' && module.exports)
  ? require('./modo-nodo')
  : { traerNodoDoc, MOTIVO_LIMITE_AGOTADO };

// ¿El doc trae texto de detalle? Heurística de respaldo para cuando no hay instantánea del esqueleto.
function tieneDetalle(doc) {
  if (!doc) return false;
  if (doc.ref) return true;
  if (doc.description && (typeof doc.description === 'string' ? doc.description : doc.description.text)) return true;
  if (doc.summary && (typeof doc.summary === 'string' ? doc.summary : doc.summary.text)) return true;
  return false;
}

function subarbolTraeDetalle(docs) {
  return Array.isArray(docs) && docs.some(tieneDetalle);
}

// Instantánea del esqueleto: claves de cada nodo, raíces y ids de los descendientes de cada raíz.
// ancestors = [librería, raíz, ..., padre]; una raíz tiene a la librería como padre (o ancestors de longitud 1).
function analizarEsqueleto(esqueleto, libId) {
  const claves = new Map();
  const raices = [];
  const descendientes = new Map();
  for (const n of esqueleto) claves.set(n._id, new Set(Object.keys(n)));
  for (const n of esqueleto) {
    const anc = Array.isArray(n.ancestors) ? n.ancestors : [];
    if ((n.parent && n.parent.id === libId) || anc.length === 1) {
      raices.push(n._id);
      if (!descendientes.has(n._id)) descendientes.set(n._id, []);
    } else if (anc.length >= 2 && anc[1] && anc[1].id) {
      const r = anc[1].id;
      if (!descendientes.has(r)) descendientes.set(r, []);
      descendientes.get(r).push(n._id);
    }
  }
  return { claves, raices, descendientes };
}

// Un doc está "enriquecido" si tiene alguna clave que su versión del esqueleto no tenía.
// Sin instantánea (llamadas antiguas o tests), se usa la heurística de texto.
function docEnriquecido(doc, claves) {
  if (!doc) return false;
  const base = claves && claves.get(doc._id);
  if (!base) return tieneDetalle(doc);
  for (const k of Object.keys(doc)) if (!base.has(k)) return true;
  return false;
}

// Lo que hay en el minimongo para una raíz y sus descendientes: la raíz primero (si está), luego el resto.
function leerSubarbol(C, raizId) {
  const docs = C.libraryNodes.find({ 'ancestors.id': raizId }).fetch();
  const raiz = typeof C.libraryNodes.findOne === 'function' ? C.libraryNodes.findOne(raizId) : null;
  return raiz ? [raiz, ...docs.filter((d) => d._id !== raizId)] : docs;
}

// { descendientes: nº de docs del subárbol sin contar la raíz, conDetalle: ¿alguno enriquecido? }
function evaluarSubarbol(docs, raizId, claves) {
  const desc = (docs || []).filter((d) => d && d._id !== raizId);
  return { descendientes: desc.length, conDetalle: desc.some((d) => docEnriquecido(d, claves)) };
}

async function exportarLibreriaSubarbol(ctx, libId, raicesPendientes, idsPendientes) {
  const { peticiones, C, sink, log = () => {}, errores = new Map(), progreso, estructura, timeoutSubarbolMs } = ctx;
  const ctxNodo = { ...ctx, errores };
  const avisos = [];

  const raices = (raicesPendientes || []).map((r) => (typeof r === 'string' ? r : r && r._id)).filter(Boolean);
  if (!raices.length) {
    await sink.cerrar();
    return { avisos, errores };
  }

  const pendientes = new Set(idsPendientes || raices); // sin la lista, se asume que las raíces están pendientes
  const claves = estructura && estructura.claves;
  const opSubarbol = { errores, ...(timeoutSubarbolMs ? { timeoutMs: timeoutSubarbolMs } : {}) };

  for (let i = 0; i < raices.length; i++) {
    const raizId = raices[i];
    // null = no se conoce la estructura: se pide el subárbol por si acaso
    const hijos = estructura ? (estructura.descendientes.get(raizId) || []) : null;
    let raizGuardada = false;

    if (hijos === null || hijos.length > 0) {
      const r = await peticiones.pedir('descendantLibraryNodes', [raizId], { ...opSubarbol, leer: () => leerSubarbol(C, raizId) });
      if (!r.ok) {
        if (r.motivo === 'too-many-requests') {
          errores.set(_nodoMod.MOTIVO_LIMITE_AGOTADO, (errores.get(_nodoMod.MOTIVO_LIMITE_AGOTADO) || 0) + 1);
        }
        continue; // se reintenta en otra ejecución
      }
      const docs = r.valor || [];
      const ev = evaluarSubarbol(docs, raizId, claves);
      if (ev.descendientes > 0 && !ev.conDetalle) {
        log('⚠️ descendantLibraryNodes devolvió solo esqueleto; el modo subarbol no cae a libraryNode por descendiente');
        avisos.push('subárbol devolvió esqueleto (usa --modo=hibrido para caer a libraryNode)');
        await sink.cerrar();
        return { avisos, errores };
      }
      for (const doc of docs) {
        if (!doc || !doc._id) continue;
        if (doc._id === raizId) {
          if (!docEnriquecido(doc, claves)) continue; // la raíz llegó sin detalle: se pide abajo
          raizGuardada = true;
        }
        await sink.agregar(doc);
      }
    }

    // La raíz: 1 'libraryNode' si sigue pendiente y no vino con detalle (hojas incluidas)
    if (!raizGuardada && pendientes.has(raizId)) {
      const doc = await _nodoMod.traerNodoDoc(ctxNodo, raizId);
      if (doc) await sink.agregar(doc);
    }
    if (progreso) progreso(i + 1, raices.length);
  }

  await sink.cerrar();
  return { avisos, errores };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    exportarLibreriaSubarbol, tieneDetalle, subarbolTraeDetalle,
    analizarEsqueleto, docEnriquecido, leerSubarbol, evaluarSubarbol,
  };
}
