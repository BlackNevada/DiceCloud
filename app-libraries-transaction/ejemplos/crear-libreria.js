// Ejemplo: crea una librería desde cero describiéndola en código y la guarda como JSON en data/v2/.
//   node ejemplos/crear-libreria.js
//   LOCAL_USER_ID=<tu id> node importar.js -l        → la importa a tu Mongo local
//
// El contenido de ejemplo ("EJEMPLO") es solo para aprender: reemplázalo por los datos de tu PDF.
const path = require('path');
const config = require('../config');
const { escribirJson, safeName } = require('../lib/fsx');
const { nodo, aplanar, idEstable, asignarIdsEstables, lineasArbol } = require('../lib/arbol');

const NOMBRE = 'Otterfolk and other races';
const libId = idEstable(`library:${NOMBRE}`); // fijo: regenerar no crea otra librería distinta

// ---- El árbol de la librería. nodo(tipo, campos, hijos) ----
// Las formas de effect, proficiency y folder-relleno están copiadas de nodos reales del SRD.
// Para otros tipos (feature, action, note...), mira uno real con:  node explorar.js "<nombre>" --json
const arbol = [
  nodo('folder', { name: 'Races' }, [
    nodo('folder', {
      name: 'Otterfolk (EJEMPLO)',
      fillSlots: true,           // "puede rellenar una ranura" (como las razas del SRD)
      slotFillerType: 'folder',
      searchable: true,
      libraryTags: ['race'],     // como las razas del SRD (llevan ['LoV', 'race']); las ranuras lo buscan por esta etiqueta
    }, [
      // Efecto: +2 a Destreza. operation: add | set | mul | conditional | fail | disadvantage ...
      nodo('effect', { name: 'Dexterity +2', stats: ['dexterity'], operation: 'add', amount: { calculation: '2' } }),
      nodo('effect', { name: 'Wisdom +1', stats: ['wisdom'], operation: 'add', amount: { calculation: '1' } }),
      // Competencia: value 1 = competente, 2 = pericia (así aparecen en el SRD)
      nodo('proficiency', { name: 'Stealth', stats: ['stealth'], value: 1 }),
    ]),
  ]),
];

asignarIdsEstables(libId, arbol);
const library = {
  _id: libId, name: NOMBRE, readers: [], writers: [], public: false,
  owner: config.localUserId ?? 'SE-REEMPLAZA-AL-IMPORTAR', subscriberCount: 0, showInMarket: false,
};
const libraryNodes = aplanar(libId, arbol);

const archivo = path.join(config.paths.v2, `${safeName(NOMBRE)}_${libId}.json`);
escribirJson(archivo, { library, libraryNodes });

console.log(lineasArbol(arbol, { prof: 5 }).join('\n'));
console.log(`\n✅ ${libraryNodes.length} nodos → ${archivo}`);
console.log('Siguiente: LOCAL_USER_ID=<tu id> node importar.js -l   (importa todo lo que haya en data/v2)');
