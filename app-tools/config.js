// Variables comunes de todo el proyecto. Casi todo se puede sobrescribir con variables de entorno.
const path = require('path');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');

const SRD = 'hAQmc87ty6DbWwZ42';

// Grupos de librerías para --batch=... (--tanda=... es alias obsoleto).
const batches = {
  srd: [SRD],
  // t1: clases (bárbaro, bardo, clérigo, guerrero, monje, paladín, explorador, pícaro, hechicero, brujo, mago)
  //     + Jon's Spell Slot Structure + Sulphur's Artificers
  t1: [
    'tnsf3YYnfkkcpF2Ec', 'XN8oocE8cMmoREchj', 'znPKr5Ch2j9bXXeys', 'ucoxyLcQMaYTK8EG5',
    '5zTd6bhF3d3Sm6LF7', 'JErLNE9r6idDRwthC', 'PTEofoSHE2C4wC6GJ', 'q3bchH48RefdQ2a3d',
    'pTKQiZaLjqz4pR4xp', 'rQZ42WPKCKxusZcgt', 'ieXqKuXqjCh7CR367', '2wuq3G9FM9bJ4sdsu',
    'ci2HXtHhC76KNCpsh',
  ],
  // t2: Tameran LoE, Obediah Slot Fillers, Stonewall Big Book, Langston Races
  t2: ['hYPp44b6DvkgZkL2o', '8weFtT657czESN8bc', '9PSLiw6Ythj8T57NB', 'nAX82dWJvjYaqRiQf'],
  // t3: Khourdaet Relics y Arianna (druidas), las más grandes
  t3: ['6zSDbwmiQvfccRWdw', 'EDBGcBPh2xsEvTvfh'],
  // t4: versiones 5e2024 que aparecen como dependencias
  t4: ['nemYFTRcYuLuRWxch', '4TCnYiivCqGG8inpo', 'MCbgoJHaHs2JNcn54', 'naZPcHB9y5KiZERkL'],
};

module.exports = {
  paths: {
    root: ROOT,
    data: DATA_DIR,
    raw: path.join(DATA_DIR, 'raw'),         // exports de la web (esquema ancestors/parent/order)
    v2: path.join(DATA_DIR, 'v2'),           // convertidos al esquema local (root/left/right)
    cache: path.join(DATA_DIR, 'cache'),     // caché en disco del exportador (reanudable)
    colecciones: process.env.COLECCIONES_JSON || path.join(DATA_DIR, 'colecciones.json'),
    perfilFirefox: process.env.PERFIL_FIREFOX || path.join(DATA_DIR, 'perfil-firefox'),
  },

  mongo: {
    url: process.env.MONGO_URL || 'mongodb://127.0.0.1:3001/meteor',
    db: process.env.DB_NAME || 'meteor',
  },

  // Idioma de los mensajes del programa ('es' | 'en'). --lang=xx y DC_LANG tienen prioridad.
  idioma: process.env.DC_LANG || 'es',

  localUserId: process.env.LOCAL_USER_ID || null,
  dryRun: process.env.DRY_RUN === '1',
  noSubscribe: process.env.NO_SUBSCRIBE === '1',
  importChunk: 500,

  web: {
    url: process.env.DICECLOUD_URL || 'https://dicecloud.com',
    loginWaitMs: 10 * 60 * 1000, // espera máxima para que inicies sesión
    maxReinicios: 5,             // veces que se reanuda si la página se recarga a mitad del export
  },

  // Ajustes del exportador (se ejecutan dentro de la página)
  exportador: {
    nodeTimeoutMs: 20000,     // espera máxima por nodo
    maxReintentos: 2,         // fallos que NO son de límite de peticiones
    maxEsperasLimite: 60,     // veces que un nodo puede toparse con el límite antes de rendirse
    listWaitMs: 30000,        // espera máxima por la lista de nodos de una librería
    pauseMs: 1500,            // pausa entre librerías
    flushCada: 50,            // nodos que se acumulan antes de escribirlos a disco
    // Fase 2: ritmo estricto 1 req/s
    modo: 'hibrido',               // 'subarbol' | 'hibrido' (defecto) | 'nodo'
    conc: 1,                       // SIEMPRE 1: nunca más de 1 petición en vuelo
    intervaloMinMs: 1000,          // suelo duro: nunca menos de 1 req/s
    intervaloInicialMs: 1100,      // arranque con margen
    intervaloMaxMs: 60000,
    jitterMaxMs: 250,              // jitter solo aditivo [0, jitterMaxMs)
    backoffFactor: 1.5,
    backoffMaxMs: 60000,
    subarbolTimeoutMs: 60000,      // espera máxima por un subárbol (descendantLibraryNodes): trae muchos nodos de una vez
    logPeticiones: true,
    rutaLog: 'data/cache/req-log.ndjson',   // relativa a DATA_DIR
  },

  srd: SRD,

  batches,           // canónico: --batch=...
  tandas: batches,   // alias obsoleto: --tanda=... (mismo objeto)
};