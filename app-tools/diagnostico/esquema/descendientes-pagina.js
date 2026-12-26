// Corre DENTRO de la página de DiceCloud. Lo inyecta descendientes.js, concatenado tras ritmo.js, peticiones.js,
// modo-nodo.js y modo-subarbol.js (de ahí salen crearRitmo, crearPeticiones y analizarEsqueleto/leerSubarbol: son
// las mismas piezas que usa el exportador, así que el diagnóstico prueba el código real).
//
// Solo LEE: no escribe nada en DiceCloud. Hace unas 5-7 suscripciones, todas a 1 req/s por peticiones.pedir().
// Devuelve datos crudos (raw); la interpretación la hace descendientes.js en Node (analizar), donde se puede testear.
//
// Qué mide, para una raíz CON hijos (la más pequeña), una raíz HOJA y un descendiente de muestra:
//   1. claves de cada documento ANTES de pedir cada cosa (el minimongo mezcla lo que publica cada suscripción)
//   2. qué claves y valores añade 'descendantLibraryNodes' (¿incluye la raíz? ¿trae detalle?)
//   3. qué claves y valores trae 'libraryNode' para el mismo nodo (¿el subárbol es equivalente?)
window.__dcDiagDescendientes = async (opts) => {
  if (typeof Meteor === 'undefined') return { error: 'sin-meteor' };
  // Estas piezas vienen concatenadas de export/*.js; si falta alguna, el exportador no está al día
  if (typeof crearRitmo !== 'function' || typeof crearPeticiones !== 'function'
      || typeof analizarEsqueleto !== 'function' || typeof leerSubarbol !== 'function') return { error: 'faltan-modulos' };

  const C = Meteor.connection._mongo_livedata_collections;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log('[dc]', ...a);
  const clonar = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const LIMITE_DOCS = 500; // tope de documentos de un subárbol en el informe

  // ---- Ritmo y puerta única a las suscripciones (igual que browser-export.js) ----
  const ahora = () => performance.now();
  const origenReloj = Date.now() - performance.now();
  const soloDefinidos = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const ritmo = crearRitmo({ ...(opts.ritmo || {}), ahora, dormir: sleep });
  if (typeof ritmo.cargarEstado === 'function') ritmo.cargarEstado(opts.ritmoEstado);
  const errores = new Map();
  const peticiones = crearPeticiones({
    meteor: Meteor, ritmo, ahora, dormir: sleep, runId: opts.runId,
    registrar: opts.logPeticiones === false
      ? null
      : (lote) => window.__dc_reqlog(lote.map((e) => ({ ...e, hora: Math.round(origenReloj + e.ts) }))),
    opciones: soloDefinidos({ timeoutMs: opts.nodeTimeoutMs, maxReintentos: opts.maxReintentos, maxEsperasLimite: opts.maxEsperasLimite }),
  });

  const clavesDe = (id) => { const d = C.libraryNodes.findOne(id); return d ? Object.keys(d) : null; };

  // Un paso: anota las claves "antes" de los ids implicados, hace UNA petición, lee mientras la suscripción está
  // activa (los campos que publica desaparecen del minimongo al detenerla) y la detiene.
  const paso = async (nombre, args, ids, leer, timeoutMs) => {
    const antes = {};
    for (const id of ids) antes[id] = clavesDe(id);
    const r = await peticiones.pedir(nombre, args, { mantener: true, leer: () => clonar(leer()), timeoutMs, errores });
    if (!r.ok) return { ok: false, motivo: r.motivo, antes };
    r.handle.detener();
    return { ok: true, antes, valor: r.valor };
  };

  const ejecutar = async () => {
    const libId = opts.libId;
    const rLib = await peticiones.pedir('library', [libId], { mantener: true, timeoutMs: opts.listWaitMs });
    const rList = await peticiones.pedir('libraryNodes', [libId, []], { mantener: true, timeoutMs: opts.listWaitMs });
    const lib = C.libraries.findOne(libId);
    const esqueleto = C.libraryNodes.find({ 'ancestors.id': libId }).fetch();
    const soltar = () => { if (rLib.handle) rLib.handle.detener(); if (rList.handle) rList.handle.detener(); };
    if (!rLib.ok || !rList.ok || !lib) { soltar(); return { error: 'libreria-no-disponible' }; }
    if (!esqueleto.length) { soltar(); return { error: 'sin-nodos' }; }

    // ---- Esqueleto: claves que trae y cuántos nodos ya traen texto ----
    const estructura = analizarEsqueleto(esqueleto, libId);
    const frecuencia = {};
    let conTexto = 0;
    for (const n of esqueleto) {
      for (const k of Object.keys(n)) frecuencia[k] = (frecuencia[k] || 0) + 1;
      if (tieneDetalle(n)) conTexto++;
    }
    const descDe = (id) => esqueleto.filter((n) => (n.ancestors || []).some((a) => a.id === id)).map((n) => n._id);
    const nHijos = (id) => descDe(id).length;

    // ---- Elección de la muestra ----
    const conHijos = estructura.raices.filter((r) => nHijos(r) > 0).sort((a, b) => nHijos(a) - nHijos(b));
    const hojas = estructura.raices.filter((r) => nHijos(r) === 0);
    if (opts.raiz && !esqueleto.some((n) => n._id === opts.raiz)) { soltar(); return { error: 'raiz-no-existe' }; }
    if (opts.nodo && !esqueleto.some((n) => n._id === opts.nodo)) { soltar(); return { error: 'nodo-no-existe' }; }
    const raiz = opts.raiz || conHijos[0] || null;
    const hoja = hojas[0] || null;
    const idsSubarbol = raiz ? descDe(raiz) : [];
    const muestra = opts.nodo || idsSubarbol[0] || null;

    const raw = {
      libId, libreria: lib.name || libId, nodos: esqueleto.length,
      esqueleto: { raices: estructura.raices.length, hojas: hojas.length, conTexto, claves: frecuencia },
      elegidos: { raiz, hoja, muestra, hijosDeRaiz: idsSubarbol.length },
      pasos: {},
    };

    if (raiz) {
      log(`Raíz con hijos elegida: ${raiz} (${idsSubarbol.length} descendientes)`);
      const sub = await paso('descendantLibraryNodes', [raiz], [raiz, ...idsSubarbol], () => leerSubarbol(C, raiz), opts.subarbolTimeoutMs);
      if (sub.ok && sub.valor.length > LIMITE_DOCS) { sub.valor = sub.valor.slice(0, LIMITE_DOCS); sub.truncado = true; }
      raw.pasos.subarbolRaiz = sub;
      raw.pasos.nodoRaiz = await paso('libraryNode', [raiz], [raiz], () => C.libraryNodes.findOne(raiz));
    }
    if (muestra) {
      raw.pasos.nodoMuestra = await paso('libraryNode', [muestra], [muestra], () => C.libraryNodes.findOne(muestra));
    }
    if (hoja) {
      log(`Raíz hoja elegida: ${hoja}`);
      raw.pasos.subarbolHoja = await paso('descendantLibraryNodes', [hoja], [hoja], () => leerSubarbol(C, hoja), opts.subarbolTimeoutMs);
      raw.pasos.nodoHoja = await paso('libraryNode', [hoja], [hoja], () => C.libraryNodes.findOne(hoja));
    }

    soltar();
    raw.errores = [...errores];
    return { raw };
  };

  try {
    return await ejecutar();
  } finally {
    try {
      await peticiones.vaciar();
      await window.__dc_ritmo(ritmo.estadoActual());
    } catch { /* se ignora */ }
  }
};
