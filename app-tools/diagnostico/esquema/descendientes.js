// Fase 4: comprueba QUÉ trae 'descendantLibraryNodes' en el servidor real, para decidir si los modos
// 'subarbol' y 'hibrido' son seguros. Solo LEE (unas 5-7 suscripciones a 1 req/s); necesita sesión iniciada en Firefox.
//
//   npm run diag:desc                              → librería de prueba (Jon's Spell Slot Structure, 56 nodos)
//   npm run diag:desc -- --lib=<idLibreria>        → otra librería (mejor pequeña, con alguna raíz con hijos)
//   npm run diag:desc -- --lib=<id> --raiz=<idNodo> --nodo=<idNodo>   → elegir raíz y nodo de muestra a mano
//   npm run diag:desc -- --json                    → imprime el análisis en JSON
//
// Responde, con datos reales:
//   1. ¿'descendantLibraryNodes' trae detalle, o solo el esqueleto que ya tenemos?
//   2. ¿incluye la propia raíz, o solo sus descendientes?
//   3. ¿el documento del subárbol es EQUIVALENTE al de 'libraryNode' (mismas claves y mismos valores)?
//   4. ¿el esqueleto ya trae texto (description/summary/ref)?
// Guarda todo (datos crudos + análisis) en data/cache/diag-descendientes.json para poder pegarlo tal cual.
//
// La interpretación está en analizar() (pura, con tests); lo que corre en la página está en descendientes-pagina.js.
// Los textos del informe están en español directamente (como auditoria.js); pasarlos a t() queda pendiente.
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { escribirJson, leerJson } = require('../../lib/fsx');
const { rutaLogPeticiones } = require('../../lib/rutas');
const { crearRunId } = require('../../export/peticiones');

const LIB_PRUEBA = '2wuq3G9FM9bJ4sdsu'; // Jon's Spell Slot Structure (56 nodos)

const AYUDA = `
Uso: npm run diag:desc -- [opciones]

  --lib=ID     librería a examinar (por defecto Jon's Spell Slot Structure, ${LIB_PRUEBA})
  --raiz=ID    nodo cuyo subárbol se pide (por defecto: la raíz con hijos más pequeña)
  --nodo=ID    descendiente de muestra para comparar subárbol y libraryNode (por defecto: el primero de la raíz)
  --json       imprime el análisis en JSON
  -h, --ayuda  esta ayuda

Hace unas 5-7 suscripciones de solo lectura a 1 petición/s y deja el resultado en data/cache/diag-descendientes.json
`;

function leerArgs(argv) {
  const a = { lib: LIB_PRUEBA, raiz: null, nodo: null, json: false, ayuda: false };
  for (const raw of argv.slice(2)) {
    const [k, ...resto] = raw.replace(/^--?/, '').split('=');
    const v = resto.join('=');
    switch (k) {
      case 'lib': a.lib = v; break;
      case 'raiz': a.raiz = v; break;
      case 'nodo': a.nodo = v; break;
      case 'json': a.json = true; break;
      case 'ayuda': case 'help': case 'h': a.ayuda = true; break;
      case 'lang': break; // el resto del proyecto lo acepta en todos los scripts
      default: throw new Error(`Opción desconocida: ${raw}`);
    }
  }
  return a;
}

// ---------- Análisis (puro) ----------
const claves = (d) => Object.keys(d || {});
// Claves que un documento tiene ahora y no tenía ANTES de pedir (el minimongo mezcla lo que publica cada suscripción)
const extras = (doc, antes) => {
  const base = new Set(antes || []);
  return claves(doc).filter((k) => !base.has(k));
};

function igualProfundo(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && igualProfundo(a[k], b[k]));
}

function diferencias(docA, docB) {
  const ka = new Set(claves(docA)), kb = new Set(claves(docB));
  return {
    soloEnA: [...ka].filter((k) => !kb.has(k)).sort(),
    soloEnB: [...kb].filter((k) => !ka.has(k)).sort(),
    distintos: [...ka].filter((k) => kb.has(k) && !igualProfundo(docA[k], docB[k])).sort(),
  };
}

const unicos = (xs) => [...new Set(xs)].sort();

function analizar(raw) {
  const p = raw.pasos || {};
  const { raiz, hoja, muestra } = raw.elegidos || {};
  const a = {
    libreria: raw.libreria, libId: raw.libId, nodos: raw.nodos,
    esqueleto: { raices: raw.esqueleto.raices, hojas: raw.esqueleto.hojas, conTexto: raw.esqueleto.conTexto, claves: Object.keys(raw.esqueleto.claves).sort() },
    elegidos: raw.elegidos,
    subarbol: null, incluyeRaiz: null, equivalencia: null, equivalenciaRaiz: null,
    libraryNodeAporta: null, veredicto: 'inconcluso', motivo: null, recomendacion: [], notas: [],
  };

  // --- ¿Qué aporta el subárbol? ---
  const sr = p.subarbolRaiz;
  let docRaizSub = null;
  if (sr && sr.ok) {
    const docs = sr.valor || [];
    docRaizSub = docs.find((d) => d._id === raiz) || null;
    const desc = docs.filter((d) => d._id !== raiz);
    const conExtras = desc.map((d) => ({ id: d._id, extras: extras(d, (sr.antes || {})[d._id]) }));
    a.subarbol = {
      descendientes: desc.length,
      enriquecidos: conExtras.filter((x) => x.extras.length).length,
      clavesQueAporta: unicos(conExtras.flatMap((x) => x.extras)),
      truncado: !!sr.truncado,
    };
  }
  const subDetalle = !!(a.subarbol && a.subarbol.enriquecidos > 0);

  // --- ¿Incluye la raíz? (la raíz o la hoja llegan con claves nuevas) ---
  const rootEnriq = docRaizSub ? extras(docRaizSub, (sr.antes || {})[raiz]).length > 0 : false;
  const sh = p.subarbolHoja;
  const docHoja = sh && sh.ok ? (sh.valor || []).find((d) => d._id === hoja) : null;
  const hojaEnriq = docHoja ? extras(docHoja, (sh.antes || {})[hoja]).length > 0 : false;
  if (rootEnriq || hojaEnriq) a.incluyeRaiz = true;
  else if (subDetalle) a.incluyeRaiz = false; // trajo detalle de los descendientes pero no de la raíz ni de la hoja
  else a.incluyeRaiz = null;                  // sin detalle en ninguna parte: no se puede decir

  // --- ¿Es el subárbol equivalente a libraryNode? (mismo nodo, mismas claves y valores) ---
  const nm = p.nodoMuestra;
  if (sr && sr.ok && nm && nm.ok) {
    const docSub = (sr.valor || []).find((d) => d._id === muestra);
    if (docSub) {
      const dif = diferencias(docSub, nm.valor);
      a.equivalencia = { nodo: muestra, soloEnSubarbol: dif.soloEnA, soloEnLibraryNode: dif.soloEnB, valoresDistintos: dif.distintos,
        igual: !dif.soloEnA.length && !dif.soloEnB.length && !dif.distintos.length };
    }
    a.libraryNodeAporta = extras(nm.valor, (nm.antes || {})[muestra]).length > 0;
  }
  const nr = p.nodoRaiz;
  if (docRaizSub && rootEnriq && nr && nr.ok) {
    const dif = diferencias(docRaizSub, nr.valor);
    a.equivalenciaRaiz = { nodo: raiz, soloEnSubarbol: dif.soloEnA, soloEnLibraryNode: dif.soloEnB, valoresDistintos: dif.distintos,
      igual: !dif.soloEnA.length && !dif.soloEnB.length && !dif.distintos.length };
  }

  // --- Veredicto y recomendación ---
  const R = a.recomendacion;
  if (!raiz) {
    a.motivo = 'sin-raiz-con-hijos';
    R.push('Esta librería no tiene ninguna raíz con descendientes: no hay subárbol que probar. Repite con otra (--lib=ID) o indica --raiz=ID.');
  } else if (!sr || !sr.ok) {
    a.motivo = 'subarbol-fallo';
    R.push(`La petición del subárbol falló (${(sr && sr.motivo) || 'sin respuesta'}). Vuelve a ejecutarlo; si se repite, revisa la sesión y el límite de peticiones.`);
  } else if (!subDetalle) {
    if (a.libraryNodeAporta === false) {
      a.motivo = 'ni-libraryNode-aporta';
      R.push('Ni el subárbol ni libraryNode añadieron nada al nodo de muestra: esta librería no sirve para decidir. Prueba con otra (--lib=ID) o con --nodo=ID.');
    } else {
      a.veredicto = 'esqueleto';
      R.push('descendantLibraryNodes solo devuelve el esqueleto: NO trae detalle. Usa --modo=nodo.');
      R.push('(--modo=hibrido funcionaría, pero haría una petición de subárbol inútil por cada raíz con hijos.)');
    }
  } else if (a.equivalencia === null) {
    a.motivo = nm && nm.ok ? 'muestra-fuera-del-subarbol' : 'libraryNode-fallo';
    R.push('El subárbol trae detalle, pero no se pudo compararlo con libraryNode (nodo de muestra no disponible). Vuelve a ejecutarlo o indica --nodo=ID de un descendiente de la raíz.');
  } else if (a.equivalencia.igual) {
    a.veredicto = 'completo';
    R.push('El subárbol trae el MISMO contenido que libraryNode para el nodo de muestra: --modo=hibrido o --modo=subarbol son seguros.');
    R.push(a.incluyeRaiz === true
      ? 'El subárbol incluye también la raíz: no hace falta pedirla aparte.'
      : 'El subárbol NO incluye la raíz: se pide aparte con libraryNode (1 petición por raíz), como hace el código actual.');
  } else {
    a.veredicto = 'parcial';
    const f = a.equivalencia;
    R.push('El subárbol trae detalle, pero NO es igual a libraryNode:');
    if (f.soloEnLibraryNode.length) R.push(`  faltan en el subárbol: ${f.soloEnLibraryNode.join(', ')}`);
    if (f.soloEnSubarbol.length) R.push(`  solo en el subárbol: ${f.soloEnSubarbol.join(', ')}`);
    if (f.valoresDistintos.length) R.push(`  valores distintos: ${f.valoresDistintos.join(', ')}`);
    R.push('--modo=subarbol e --modo=hibrido guardarían nodos incompletos o distintos. Usa --modo=nodo hasta revisarlo.');
  }

  // --- Notas ---
  if (raw.esqueleto.conTexto > 0) {
    a.notas.push(`El esqueleto (libraryNodes) ya trae texto (description/summary/ref) en ${raw.esqueleto.conTexto} de ${raw.nodos} nodos: `
      + 'decidir "tiene detalle" por la presencia de texto daría falsos positivos; el código corregido compara claves contra el esqueleto y no se ve afectado.');
  }
  if (a.subarbol && a.subarbol.truncado) a.notas.push('El subárbol era muy grande: el informe usa solo los primeros 500 documentos.');
  if (a.equivalenciaRaiz && !a.equivalenciaRaiz.igual) a.notas.push('La raíz del subárbol tampoco es idéntica a su libraryNode (ver equivalenciaRaiz en el JSON).');
  if (raw.errores && raw.errores.length) a.notas.push(`Motivos de fallo durante la prueba: ${JSON.stringify(raw.errores)}`);
  return a;
}

const SI_NO = (v) => (v === true ? 'sí' : v === false ? 'no' : 'no se pudo determinar');
const ETIQUETA = { completo: '✅ COMPLETO', parcial: '⚠️ PARCIAL', esqueleto: '❌ SOLO ESQUELETO', inconcluso: '❔ INCONCLUSO' };

function formatoTexto(a) {
  const L = [];
  L.push(`\nLibrería: ${a.libreria} [${a.libId}] — ${a.nodos} nodos (${a.esqueleto.raices} raíces, ${a.esqueleto.hojas} hojas)`);
  L.push(`Muestra: raíz ${a.elegidos.raiz || '-'} (${a.elegidos.hijosDeRaiz || 0} descendientes) | nodo ${a.elegidos.muestra || '-'} | raíz hoja ${a.elegidos.hoja || '-'}`);
  L.push('');
  L.push(`Veredicto: ${ETIQUETA[a.veredicto]}`);
  L.push(`  ¿descendantLibraryNodes trae detalle?   ${a.subarbol ? `${a.subarbol.enriquecidos} de ${a.subarbol.descendientes} descendientes con claves nuevas` : 'no se pudo determinar'}`);
  if (a.subarbol && a.subarbol.clavesQueAporta.length) L.push(`  claves que aporta el subárbol:          ${a.subarbol.clavesQueAporta.join(', ')}`);
  L.push(`  ¿incluye la propia raíz?                ${SI_NO(a.incluyeRaiz)}`);
  if (a.equivalencia) L.push(`  ¿igual a libraryNode (nodo ${a.equivalencia.nodo})?   ${SI_NO(a.equivalencia.igual)}`);
  L.push(`  ¿el esqueleto ya trae texto?            ${a.esqueleto.conTexto > 0 ? `sí, en ${a.esqueleto.conTexto} nodos` : 'no'}`);
  L.push('');
  L.push('Recomendación:');
  for (const r of a.recomendacion) L.push(`  ${r}`);
  if (a.notas.length) { L.push(''); L.push('Notas:'); for (const n of a.notas) L.push(`  - ${n}`); }
  return L.join('\n');
}

// ---------- Ejecución con Playwright ----------
const MENSAJES_ERROR = {
  'sin-meteor': 'Meteor no está disponible en esta página',
  'faltan-modulos': 'Faltan piezas del exportador: modo-subarbol.js debe exportar analizarEsqueleto y leerSubarbol (¿aplicaste correcciones-fase3.zip antes de esta?)',
  'libreria-no-disponible': (a) => `No se pudo cargar la librería ${a.lib} (¿id correcto, privada o sin sesión?)`,
  'sin-nodos': (a) => `La librería ${a.lib} no tiene nodos visibles`,
  'raiz-no-existe': (a) => `--raiz=${a.raiz} no es un nodo de la librería ${a.lib}`,
  'nodo-no-existe': (a) => `--nodo=${a.nodo} no es un nodo de la librería ${a.lib}`,
};

const construirScript = () => [
  ['..', '..', 'export', 'ritmo.js'], ['..', '..', 'export', 'peticiones.js'],
  ['..', '..', 'export', 'modo-nodo.js'], ['..', '..', 'export', 'modo-subarbol.js'], ['descendientes-pagina.js'],
].map((partes) => fs.readFileSync(path.join(__dirname, ...partes), 'utf8')).join('\n;\n');

async function main() {
  const args = leerArgs(process.argv);
  if (args.ayuda) { console.log(AYUDA); return; }

  const sesion = require('../../export/sesion');
  const { estadoParaRitmo } = require('../../export/run-export');
  const ESTADO = path.join(config.paths.cache, 'estado.json');
  const leerEstado = () => { try { return leerJson(ESTADO); } catch { return {}; } };
  const log = rutaLogPeticiones();
  const runId = crearRunId();
  fs.mkdirSync(config.paths.cache, { recursive: true });

  const opciones = {
    libId: args.lib, raiz: args.raiz, nodo: args.nodo,
    ritmo: {
      intervaloMinMs: config.exportador.intervaloMinMs, intervaloInicialMs: config.exportador.intervaloInicialMs,
      intervaloMaxMs: config.exportador.intervaloMaxMs, jitterMaxMs: config.exportador.jitterMaxMs,
      backoffFactor: config.exportador.backoffFactor, backoffMaxMs: config.exportador.backoffMaxMs,
    },
    ritmoEstado: estadoParaRitmo(leerEstado()),
    runId, logPeticiones: config.exportador.logPeticiones,
    nodeTimeoutMs: config.exportador.nodeTimeoutMs, maxReintentos: config.exportador.maxReintentos,
    maxEsperasLimite: config.exportador.maxEsperasLimite, listWaitMs: config.exportador.listWaitMs,
    subarbolTimeoutMs: config.exportador.subarbolTimeoutMs,
  };

  const context = await sesion.lanzarNavegador(config);
  let resultado;
  try {
    const page = context.pages()[0] || (await context.newPage());
    page.on('console', (m) => { if (m.text().startsWith('[dc]')) console.log(m.text().slice(5)); });
    page.on('pageerror', (e) => console.error('[página]', e.message));
    await page.exposeFunction('__dc_ritmo', (estado) => {
      escribirJson(ESTADO, { ...leerEstado(), ...(typeof estado === 'number' ? { intervalo: estado } : estado) });
    });
    await page.exposeFunction('__dc_reqlog', (entradas) => {
      if (!config.exportador.logPeticiones) return;
      const lista = Array.isArray(entradas) ? entradas : [entradas];
      if (!lista.length) return;
      fs.mkdirSync(path.dirname(log), { recursive: true });
      fs.appendFileSync(log, lista.map((e) => JSON.stringify(e)).join('\n') + '\n');
    });
    console.log(`runId: ${runId}`);
    await page.goto(config.web.url);
    await sesion.esperarSesion(page, config);
    await sesion.inyectar(page, construirScript());
    resultado = await page.evaluate((o) => window.__dcDiagDescendientes(o), opciones);
  } finally {
    await context.close();
  }

  if (!resultado || resultado.error) {
    const m = resultado && MENSAJES_ERROR[resultado.error];
    console.error(`Error: ${resultado ? (typeof m === 'function' ? m(args) : m || resultado.error) : 'sin resultado'}`);
    process.exitCode = 1;
    return;
  }

  const analisis = analizar(resultado.raw);
  const salida = path.join(config.paths.cache, 'diag-descendientes.json');
  escribirJson(salida, { generado: new Date().toISOString(), runId, raw: resultado.raw, analisis });
  console.log(args.json ? JSON.stringify(analisis, null, 2) : formatoTexto(analisis));
  console.log(`\nDatos completos en ${salida}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

module.exports = { leerArgs, analizar, formatoTexto, igualProfundo, diferencias, construirScript, LIB_PRUEBA };
