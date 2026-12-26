// Ejemplo: editar nodos de una librería directamente en su JSON (data/v2/*.json) por código.
//   node ejemplos/editar-nodos.js "<archivo.json>"        → vista previa: muestra qué cambiaría
//   node ejemplos/editar-nodos.js "<archivo.json>" -y     → guarda (antes copia el original a data/respaldo/)
// Después, para llevarlo a tu Mongo:
//   · Si solo cambiaste valores de campos:   LOCAL_USER_ID=<id> node importar.js -l
//   · Si añadiste/borraste/moviste nodos:    node borrar-libreria.js --ids=<idLibreria> -y   y luego importar
//     (importar solo sobrescribe: los nodos que ya no existen en el JSON se quedarían en la base)
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { leerJson, escribirJson } = require('../lib/fsx');
const { esEsquemaNuevo } = require('../lib/convert');
const { construirArbol, aplanar, buscar, nodo, asignar, recorrer, asignarIdsEstables } = require('../lib/arbol');

// ===================== EDITA AQUÍ: reglas de cambio =====================
// Cada regla recibe el árbol y devuelve cuántos cambios hizo. Si no encuentra nada, devuelve 0.
const REGLAS = [
  {
    // 1) Cambiar campos de un nodo (los anidados con ruta con puntos)
    nombre: 'Effect "Dexterity +2" → +1',
    aplicar: (arbol) => {
      const hits = buscar(arbol, (n) => n.type === 'effect' && n.name === 'Dexterity +2');
      hits.forEach(({ nodo: n }) => { asignar(n, 'amount.calculation', '1'); n.name = 'Dexterity +1'; });
      return hits.length;
    },
  },
  {
    // 2) Añadir un hijo a una carpeta (solo si aún no está: la regla es repetible)
    nombre: 'Añadir competencia en Athletics a la raza de ejemplo',
    aplicar: (arbol) => {
      let cambios = 0;
      for (const { nodo: carpeta } of buscar(arbol, (n) => n.type === 'folder' && n.name === 'Otterfolk (EJEMPLO)')) {
        if (carpeta.hijos.some((h) => h.type === 'proficiency' && h.name === 'Athletics')) continue;
        carpeta.hijos.push(nodo('proficiency', { name: 'Athletics', stats: ['athletics'], value: 1 }));
        cambios++;
      }
      return cambios;
    },
  },
  // 3) Borrar nodos (descomenta para probar):
  // {
  //   nombre: 'Borrar la competencia en Stealth',
  //   aplicar: (arbol) => {
  //     const hits = buscar(arbol, (n) => n.type === 'proficiency' && n.name === 'Stealth');
  //     hits.forEach(({ nodo: n, padre }) => { (padre ? padre.hijos : arbol).splice((padre ? padre.hijos : arbol).indexOf(n), 1); });
  //     return hits.length;
  //   },
  // },
];
// =======================================================================

function main() {
  const args = process.argv.slice(2);
  const confirmar = args.includes('-y') || args.includes('--confirmar');
  const entrada = args.find((a) => !a.startsWith('-'));
  if (!entrada) { console.log('Uso: node ejemplos/editar-nodos.js "<archivo.json>" [-y]'); process.exitCode = 1; return; }

  const data = leerJson(entrada);
  if (!esEsquemaNuevo(data.libraryNodes)) {
    console.error('Este archivo no está en el esquema local (root/left/right). Convierte primero: npm run convertir');
    process.exitCode = 1;
    return;
  }

  const arbol = construirArbol(data.libraryNodes);
  let total = 0;
  for (const regla of REGLAS) {
    const n = regla.aplicar(arbol);
    console.log(`${n ? '✏️ ' : '– '} ${regla.nombre}: ${n} cambio(s)`);
    total += n;
  }
  if (!total) { console.log('\nNada que cambiar.'); return; }

  asignarIdsEstables(data.library._id, arbol); // solo afecta a nodos nuevos (los que no tienen _id)
  const nuevos = aplanar(data.library._id, arbol);
  console.log(`\nNodos: ${data.libraryNodes.length} → ${nuevos.length}`);

  if (!confirmar) { console.log('Vista previa: no se guardó nada. Añade -y para guardar.'); return; }

  const respaldo = path.join(config.paths.data, 'respaldo', `${path.basename(entrada, '.json')}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(respaldo), { recursive: true });
  fs.copyFileSync(entrada, respaldo);
  escribirJson(entrada, { ...data, libraryNodes: nuevos });
  console.log(`✅ Guardado. Respaldo del original: ${respaldo}`);
}

main();
