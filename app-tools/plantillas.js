// Extrae de tu Mongo local ejemplos REALES (los más completos) de cada tipo de nodo que usa el generador
// de la raza, y los guarda en data/plantillas.json. Solo lectura.
//   npm run plantillas
// Conviene tener importadas antes el SRD y, si puedes, una librería de razas (p. ej. Langston's Journal of Races):
// así hay más ejemplos entre los que elegir.
const { ARCHIVO } = require('./lib/plantillas');
const { escribirJson } = require('./lib/fsx');
const { conMongo } = require('./lib/mongo');

const sinPesados = { projection: { icon: 0, cache: 0 } };

const BUSCAR = [
  { clave: 'note', filtro: { type: 'note' }, usoEn: 'rasgos de texto (si no hay "feature")' },
  { clave: 'feature', filtro: { type: 'feature' }, usoEn: 'rasgos de la raza', opcional: true },
  { clave: 'effect', filtro: { type: 'effect', operation: 'add' }, usoEn: 'bonos de característica y de velocidad' },
  { clave: 'proficiency', filtro: { type: 'proficiency' }, usoEn: 'competencias e idiomas' },
  { clave: 'damageMultiplier', filtro: { type: 'damageMultiplier', name: /^Resistance: / }, usoEn: 'resistencia al frío' },
  { clave: 'skill', filtro: { type: 'skill', variableName: /Language$/ }, usoEn: 'el idioma nuevo (Otteren)' },
  { clave: 'propertySlot', filtro: { type: 'propertySlot' }, usoEn: 'la ranura de subraza' },
  { clave: 'folderRelleno', filtro: { type: 'folder', fillSlots: true }, usoEn: 'carpetas que rellenan ranuras' },
];

// El candidato más completo = el que más información trae
const elegir = (candidatos) => candidatos.reduce((mejor, n) => (!mejor || JSON.stringify(n).length > JSON.stringify(mejor).length ? n : mejor), null);

async function main() {
  const plantillas = {};
  await conMongo(async (db) => {
    for (const b of BUSCAR) {
      const candidatos = await db.collection('libraryNodes').find(b.filtro, sinPesados).limit(300).toArray();
      const n = elegir(candidatos);
      if (!n) {
        console.log(`${b.opcional ? '–' : '⚠️'} ${b.clave}: sin ejemplos en tu base${b.opcional ? ' (opcional)' : ''}`);
        continue;
      }
      plantillas[b.clave] = n;
      const claves = Object.keys(n).filter((k) => !['_id', 'root', 'left', 'right'].includes(k));
      console.log(`✅ ${b.clave}: ${JSON.stringify(n.name ?? '(sin nombre)')} de ${n.root?.id}  →  ${claves.join(', ')}`);
    }
  });
  escribirJson(ARCHIVO, plantillas);
  console.log(`\nGuardadas ${Object.keys(plantillas).length} plantillas en ${ARCHIVO}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

module.exports = { elegir };
