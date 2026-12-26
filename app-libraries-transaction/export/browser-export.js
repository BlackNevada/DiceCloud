// Se ejecuta DENTRO de la página de DiceCloud: lo inyecta run-export.js (no se pega a mano en la consola),
// concatenado tras ritmo.js, peticiones.js, modo-nodo.js, modo-subarbol.js y modo-hibrido.js:
// crearRitmo, crearPeticiones, exportarLibreriaNodo, exportarLibreriaSubarbol, exportarLibreriaHibrido y
// analizarEsqueleto están en el scope del IIFE (en la página no hay require).
// Depende de las funciones window.__dc_* que expone Playwright para escribir a disco.
//
// Todas las suscripciones —incluido el catálogo— pasan por peticiones.pedir(): ahí se aplica el ritmo
// (1 petición/s), la política de reintentos y el registro (req-log.ndjson). Aquí no hay Meteor.subscribe directo.
window.__dcExport = async (opts) => {
  if (typeof Meteor === 'undefined') return { error: 'Meteor no está disponible en esta página' };

  const C = Meteor.connection._mongo_livedata_collections;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log('[dc]', ...a);
  const anotar = (mapa, clave) => mapa.set(clave, (mapa.get(clave) || 0) + 1);

  // ---- Ritmo y puerta única a las suscripciones ----
  const ahora = () => performance.now();
  const origenReloj = Date.now() - performance.now();
  const soloDefinidos = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

  const ritmo = crearRitmo({ ...(opts.ritmo || {}), ahora, dormir: sleep });
  if (typeof ritmo.cargarEstado === 'function') ritmo.cargarEstado(opts.ritmoEstado);

  const peticiones = crearPeticiones({
    meteor: Meteor,
    ritmo,
    ahora,
    dormir: sleep,
    runId: opts.runId,
    registrar: opts.logPeticiones === false
      ? null
      : (lote) => window.__dc_reqlog(lote.map((e) => ({ ...e, hora: Math.round(origenReloj + e.ts) }))),
    opciones: soloDefinidos({
      timeoutMs: opts.nodeTimeoutMs,
      maxReintentos: opts.maxReintentos,
      maxEsperasLimite: opts.maxEsperasLimite,
    }),
  });

  const msPorPeticion = () => ritmo.estadoActual().intervalo + (((opts.ritmo || {}).jitterMaxMs) || 0) / 2;

  // ---- Selección de modo (subarbol | hibrido | nodo) ----
  // En la página, los tres módulos están en el scope del IIFE (concatenados antes).
  const MODOS = {
    subarbol: exportarLibreriaSubarbol,
    hibrido: exportarLibreriaHibrido,
    nodo: exportarLibreriaNodo,
  };
  // Si opts.modo no se especifica (p. ej. llamada directa, tests), usar 'nodo' (comportamiento clásico).
  // El default real del CLI es 'hibrido': viene de config.exportador.modo y run-export.js lo pasa siempre.
  const modoNombre = (opts.modo && MODOS[opts.modo]) ? opts.modo : 'nodo';
  const modoFn = MODOS[modoNombre];

  // Documento de la librería + lista de nodos (esqueleto). Las dos suscripciones quedan abiertas hasta stop().
  const suscribirLibreria = async (libId) => {
    const rLib = await peticiones.pedir('library', [libId], { mantener: true, timeoutMs: opts.listWaitMs });
    const rList = await peticiones.pedir('libraryNodes', [libId, []], { mantener: true, timeoutMs: opts.listWaitMs });
    return {
      ready: rLib.ok && rList.ok,
      stop: () => {
        if (rLib.handle) rLib.handle.detener();
        if (rList.handle) rList.handle.detener();
      },
    };
  };

  const ejecutar = async () => {
    // ---- Catálogo de tu cuenta: librerías y colecciones ----
    const rCatalogo = await peticiones.pedir('libraries', [], { mantener: true, timeoutMs: opts.listWaitMs });
    if (!rCatalogo.ok) return { error: 'catalogoNoDisponible' };

    const colecciones = C.libraryCollections ? C.libraryCollections.find().fetch() : [];
    if (opts.guardarColecciones) await window.__dc_colecciones(colecciones);

    // ---- Selección de librerías ----
    const cola = [];
    const vistas = new Set();
    const agregar = (id) => { if (id && !vistas.has(id)) { vistas.add(id); cola.push(id); } };

    for (const id of opts.ids) agregar(id);
    for (const nombre of opts.nombres) {
      const l = C.libraries.find({ name: nombre }).fetch()[0];
      if (l) agregar(l._id); else log(`⚠️ No hay ninguna librería llamada "${nombre}" en tu catálogo`);
    }
    if (opts.coleccion) {
      const q = opts.coleccion.toLowerCase();
      const cs = colecciones.filter((c) => c._id === opts.coleccion || (c.name || '').toLowerCase().includes(q));
      if (!cs.length) log(`⚠️ Ninguna colección coincide con "${opts.coleccion}"`);
      for (const c of cs) { log(`Colección "${c.name}": ${(c.libraries || []).length} librerías`); (c.libraries || []).forEach(agregar); }
    }
    if (opts.todas) C.libraries.find().fetch().forEach((l) => agregar(l._id));

    if (!cola.length) return { error: 'No hay nada que exportar con esa selección' };

    const resumen = [];
    log(`Librerías a procesar: ${cola.length}${opts.contar ? ' (solo contar)' : ''} | modo: ${modoNombre}`);

    for (let i = 0; i < cola.length; i++) {
      const libId = cola[i];
      log(`(${i + 1}/${cola.length}) ${libId}: cargando lista de nodos...`);

      const h = await suscribirLibreria(libId);
      const lib = C.libraries.findOne(libId);
      if (!lib) {
        log(`⚠️ No se encontró la librería ${libId} (¿privada o sin permisos?). Se omite.`);
        resumen.push({ librería: libId, nodos: 0, references: 0, refsSinDestino: '-', sinDetalle: '-', seg: 0, avisos: 'no encontrada' });
        h.stop();
        continue;
      }
      const nombre = lib.name ?? libId;
      const esqueleto = C.libraryNodes.find({ 'ancestors.id': libId }).fetch();
      const avisos = [];
      if (!h.ready) avisos.push('lista incompleta');

      const refsEsq = esqueleto.filter((n) => n.type === 'reference');
      if (opts.referenciadas) {
        for (const n of refsEsq) agregar(n.cache && n.cache.library && n.cache.library.id);
      }

      if (!esqueleto.length) {
        avisos.push('0 nodos: sin permiso, vacía o no publicada');
        resumen.push({ librería: nombre, nodos: 0, references: 0, refsSinDestino: '-', sinDetalle: '-', seg: 0, avisos: avisos.join('; ') });
        h.stop();
        continue;
      }

      const ids = esqueleto.map((n) => n._id);

      if (opts.contar) {
        const enCache = new Set(await window.__dc_cacheados(libId));
        const faltan = ids.filter((id) => !enCache.has(id)).length;
        resumen.push({
          librería: nombre, nodos: esqueleto.length, references: refsEsq.length,
          refsSinDestino: '-', sinDetalle: faltan, seg: 0,
          avisos: `≈ ${Math.ceil((faltan * msPorPeticion()) / 60000)} min al ritmo actual (${Math.round(ritmo.estadoActual().intervalo)} ms)`,
        });
        h.stop();
        await sleep(opts.pauseMs);
        continue;
      }

      // El esqueleto se guarda en disco; Node responde con los ids que ya tienen detalle en caché
      const cacheados = new Set(await window.__dc_esqueleto(libId, lib, esqueleto));
      const pendientes = ids.filter((id) => !cacheados.has(id));
      log(`   ${nombre}: ${esqueleto.length} nodos, ${cacheados.size} ya en caché, faltan ${pendientes.length}. ` +
          `≈ ${Math.ceil((pendientes.length * msPorPeticion()) / 60000)} min al ritmo actual (se ajusta solo).`);

      const t0 = Date.now();
      const errores = new Map();

      // ---- sink: guardado por lotes (flushCada) ----
      let buffer = [];
      const volcar = async () => {
        if (!buffer.length) return;
        const lote = buffer;
        buffer = [];
        await window.__dc_detalles(libId, lote);
      };
      const sink = {
        async agregar(doc) {
          buffer.push(doc);
          if (buffer.length >= opts.flushCada) await volcar();
        },
        async cerrar() { await volcar(); },
      };

      // ---- estructura del esqueleto (instantánea ANTES de pedir nada más) ----
      // Raíces con trabajo pendiente: la propia raíz O alguno de sus descendientes. (Antes solo contaba la raíz:
      // con las raíces ya en caché y los descendientes sin bajar, el modo subarbol no hacía nada y no avisaba.)
      const estructura = analizarEsqueleto(esqueleto, libId);
      const pend = new Set(pendientes);
      const raicesPendientes = estructura.raices.filter(
        (r) => pend.has(r) || (estructura.descendientes.get(r) || []).some((id) => pend.has(id)),
      );

      // ---- ctx para el modo ----
      const ctx = {
        peticiones, C, sink, conc: opts.conc,
        log, sleep, errores,
        estructura,
        timeoutSubarbolMs: opts.subarbolTimeoutMs,
        progreso: (n, total) => {
          const e = ritmo.estadoActual();
          log(`      ${n}/${total} | intervalo ${Math.round(e.intervalo)} ms | límites: ${e.vecesLimite}`);
        },
      };

      // ---- delegar en el modo elegido ----
      const rModo = await modoFn(ctx, libId, raicesPendientes, pendientes);
      avisos.push(...(rModo.avisos || []));

      if (errores.size) {
        log('   Motivos de fallo (sin contar el límite de peticiones):', JSON.stringify([...errores]));
      }

      const rep = await window.__dc_finalizar(libId);
      if (rep.sinDetalle) avisos.push(`${rep.sinDetalle} nodos sin detalle: vuelve a ejecutar para reanudar`);
      if (rep.refsSinDestino) avisos.push(`${rep.refsSinDestino} references sin destino`);

      resumen.push({
        librería: nombre, nodos: rep.nodos, references: rep.references,
        refsSinDestino: rep.refsSinDestino, sinDetalle: rep.sinDetalle,
        seg: Math.round((Date.now() - t0) / 1000),
        avisos: avisos.join('; ') || 'ok',
      });
      log(`   ${rep.archivo ? `Guardada: ${rep.archivo}` : 'INCOMPLETA: no se escribió el archivo final'}`);

      await peticiones.vaciar();
      await window.__dc_ritmo(ritmo.estadoActual());
      h.stop();
      await sleep(opts.pauseMs);
    }

    const final = ritmo.estadoActual();
    return { resumen, vecesLimite: final.vecesLimite, intervalo: final.intervalo, modo: modoNombre };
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