// Genera la librería "Otterfolk and other races" a partir de otterfolk/datos.js y la guarda en data/v2/.
//   npm run plantillas            (una vez: copia formas REALES de nodos desde tu base)
//   npm run generar:otterfolk             (esquema de develop → data/v2)
//   npm run generar:otterfolk -- --web    (esquema de la web/master → data/raw)
//   LOCAL_USER_ID=<tu id> node importar.js -l --solo=Otterfolk   (con --web: -lw)
//
// Estructura (como las razas de las librerías actuales: la raza y cada subraza son rellenos separados):
//   Races/
//     Otterfolk           (relleno de la ranura de raza, etiqueta "race")
//       bonos, competencias, idiomas nuevos, rasgos
//       ranura "Subrace"  (acepta rellenos con la etiqueta de subraza)
//     Sea Otter           (relleno de subraza)
//     River Otter         (relleno de subraza)
const path = require('path');
const config = require('../config');
const { escribirJson, safeName } = require('../lib/fsx');
const { idEstable, asignarIdsEstables, aplanar, aplanarWeb, lineasArbol } = require('../lib/arbol');
const { cargar, crear, ponerTexto, reemplazarCadenas } = require('../lib/plantillas');
const datos = require('./datos');

const NOMBRE_STAT = { strength: 'Strength', dexterity: 'Dexterity', constitution: 'Constitution', intelligence: 'Intelligence', wisdom: 'Wisdom', charisma: 'Charisma' };
const avisos = [];

function generar(P, datos) {
  const hayFeature = Boolean(P.feature);
  const tipoRasgo = hayFeature ? 'feature' : 'note';
  if (!Object.keys(P).length) avisos.push('No hay data/plantillas.json: se usan formas mínimas. Ejecuta `npm run plantillas` para copiar las de tu base.');
  else if (!hayFeature) avisos.push('No hay ningún nodo "feature" en tu base: los rasgos se crean como "note".');

  const efecto = (nombre, stat, operacion, valor) =>
    crear(P, 'effect', { name: nombre, stats: [stat], operation: operacion, amount: { calculation: String(valor) } });
  const bono = ({ stat, valor }) => efecto(`${valor > 0 ? '+' : ''}${valor} ${NOMBRE_STAT[stat] ?? stat}`, stat, 'add', valor);
  const competencia = ({ nombre, stat }) => crear(P, 'proficiency', { name: nombre, stats: [stat], value: 1 });
  const rasgo = ({ nombre, texto }) => { const n = crear(P, hayFeature ? 'feature' : 'note', { name: nombre }, tipoRasgo); ponerTexto(n, texto); return n; };

  const idioma = ({ nombre, variableName }) => crear(P, 'skill', { name: nombre, variableName });

  const resistencia = ({ nombre, tipo }) => {
    const n = crear(P, 'damageMultiplier', { name: nombre, value: 0.5 });
    if (P.damageMultiplier) {
      const original = String(P.damageMultiplier.name ?? '').replace(/^Resistance:\s*/i, '').trim();
      const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
      let cambiado = reemplazarCadenas(reemplazarCadenas({ ...n, name: undefined }, original.toLowerCase(), tipo), cap(original.toLowerCase()), cap(tipo));
      if (JSON.stringify(cambiado) === JSON.stringify({ ...n, name: undefined })) {
        avisos.push(`Resistencia "${nombre}": no encontré en la plantilla dónde va el tipo de daño; revisa ese nodo con explorar.js.`);
      }
      return { ...cambiado, name: nombre, hijos: [] };
    }
    avisos.push(`Resistencia "${nombre}": sin plantilla; usé damageTypes: ['${tipo}'] (de memoria). Revísalo.`);
    return { ...n, damageTypes: [tipo] };
  };

  const ranura = (nombre, etiqueta) => {
    const n = crear(P, 'propertySlot', { name: nombre, slotTags: [etiqueta] });
    if ('slotType' in n) n.slotType = 'folder';
    return n;
  };

  const relleno = (nombre, etiquetas, hijos) => ({
    ...crear(P, 'folderRelleno', { name: nombre, fillSlots: true, slotFillerType: 'folder', searchable: true, libraryTags: etiquetas }, 'folder'),
    hijos,
  });

  const raices = [];
  const carpetaRazas = crear(P, 'folderRelleno', { name: 'Races' }, 'folder');
  delete carpetaRazas.fillSlots; delete carpetaRazas.slotFillerType; delete carpetaRazas.searchable;
  raices.push(carpetaRazas);

  for (const raza of datos.razas) {
    const hijosRaza = [
      ...(raza.bonos ?? []).map(bono),
      ...(raza.idiomasNuevos ?? []).map(idioma),
      ...(raza.competencias ?? []).map(competencia),
      ...(raza.rasgos ?? []).map(rasgo),
      ranura('Subrace', raza.etiquetaSubraza),
    ];
    carpetaRazas.hijos.push(relleno(raza.nombre, ['race'], hijosRaza));

    for (const sub of raza.subrazas ?? []) {
      carpetaRazas.hijos.push(relleno(sub.nombre, [raza.etiquetaSubraza], [
        ...(sub.bonos ?? []).map(bono),
        ...(sub.efectos ?? []).map((e) => efecto(e.nombre, e.stat, e.operacion, e.valor)),
        ...(sub.resistencias ?? []).map(resistencia),
        ...(sub.rasgos ?? []).map(rasgo),
      ]));
    }
  }
  return raices;
}

function main() {
  // --web: esquema de la web / rama master (ancestors/parent/order) → data/raw. Sin la opción: esquema de develop → data/v2.
  const web = process.argv.includes('--web');
  const arbol = generar(cargar(), datos);
  const libId = idEstable(`library:${datos.libreria}`); // mismo id siempre: regenerar sobrescribe, no duplica
  asignarIdsEstables(libId, arbol);

  const library = { _id: libId, name: datos.libreria, readers: [], writers: [], public: false,
    owner: config.localUserId ?? 'SE-REEMPLAZA-AL-IMPORTAR', subscriberCount: 0, showInMarket: false };
  const libraryNodes = web ? aplanarWeb(libId, arbol) : aplanar(libId, arbol);

  const archivo = path.join(web ? config.paths.raw : config.paths.v2, `${safeName(datos.libreria)}_${libId}.json`);
  escribirJson(archivo, { library, libraryNodes });

  console.log(lineasArbol(arbol, { prof: 4 }).map((l) => (l.length > 150 ? `${l.slice(0, 150)}…` : l)).join('\n'));
  console.log(`\n✅ ${libraryNodes.length} nodos (esquema ${web ? 'de la web' : 'de develop'}) → ${archivo}`);
  if (avisos.length) { console.log('\n⚠️ Avisos:'); avisos.forEach((a) => console.log(` - ${a}`)); }
  console.log(`\nCréditos: ${datos.creditos}`);
  console.log(`Importar: LOCAL_USER_ID=<tu id> node importar.js -l${web ? 'w' : ''} --solo=Otterfolk`);
}

if (require.main === module) main();
module.exports = { generar };
