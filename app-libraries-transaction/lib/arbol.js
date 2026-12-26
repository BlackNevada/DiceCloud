// Trabajar con los nodos de una librería (esquema local root/left/right) como si fueran un árbol.
//
// En tu DiceCloud local un nodo NO guarda quién es su padre: la jerarquía está en dos números,
// `left` y `right` ("conjuntos anidados"). Un nodo B es hijo/descendiente de A si
//     A.left < B.left  y  B.right < A.right
// Por eso, al insertar o mover nodos hay que recalcular left/right de todo el árbol.
// Aquí se hace así: plano → árbol (construirArbol) → editar el árbol → plano (aplanar).
const crypto = require('crypto');

const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz'; // el mismo que usa Meteor (Random.id)
const nuevoId = () => Array.from({ length: 17 }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('');

// ID que depende solo de la semilla: así, volver a generar la misma librería produce los mismos _id
// y al reimportar se sobrescribe en vez de duplicar.
const idEstable = (semilla) => {
  const h = crypto.createHash('sha256').update(semilla).digest();
  return Array.from({ length: 17 }, (_, i) => ALFABETO[h[i] % ALFABETO.length]).join('');
};

// Asigna a cada nodo sin _id uno estable según su posición en el árbol.
function asignarIdsEstables(libId, raices) {
  const rec = (lista, prefijo) => lista.forEach((n, i) => {
    const ruta = `${prefijo}/${i}`;
    n._id ??= idEstable(`${libId}${ruta}`);
    rec(n.hijos || [], ruta);
  });
  rec(raices, '');
}

// Plano (con left/right) → árbol anidado: cada nodo lleva `hijos`. Quita root/left/right.
function construirArbol(nodes) {
  const orden = [...nodes].sort((a, b) => a.left - b.left);
  const raices = [];
  const pila = [];
  for (const n of orden) {
    const { left, right, root, parentId, ...resto } = n; // parentId se recalcula en aplanar()
    const item = { ...resto, hijos: [] };
    while (pila.length && pila[pila.length - 1].right < left) pila.pop(); // ya salimos de ese nodo
    (pila.length ? pila[pila.length - 1].item.hijos : raices).push(item);
    pila.push({ item, right });
  }
  return raices;
}

// Árbol → plano. Asigna _id si falta, `root`, `parentId` (salvo en la raíz) y left/right nuevos
// (recorrido en profundidad).
function aplanar(libId, raices) {
  let contador = 1;
  const salida = [];
  const visitar = (nodo, padreId) => {
    const { hijos = [], parentId, ...props } = nodo;
    const plano = { ...props, _id: props._id ?? nuevoId(), root: { collection: 'libraries', id: libId }, left: contador++, right: null };
    if (padreId) plano.parentId = padreId;
    salida.push(plano);
    hijos.forEach((h) => visitar(h, plano._id));
    plano.right = contador++;
  };
  raices.forEach((r) => visitar(r, null));
  return salida;
}


// Árbol → plano en el ESQUEMA DE LA WEB (el de la rama master): cada nodo lleva `ancestors` (de la librería
// hasta su padre), `parent` y `order` (posición global en recorrido en profundidad, desde 0).
function aplanarWeb(libId, raices) {
  let orden = 0;
  const salida = [];
  const visitar = (nodo, ancestros) => {
    const { hijos = [], parentId, left, right, root, ...props } = nodo;
    const _id = props._id ?? nuevoId();
    const padre = ancestros[ancestros.length - 1];
    salida.push({ ...props, _id, ancestors: ancestros, parent: { id: padre.id, collection: padre.collection }, order: orden++ });
    hijos.forEach((h) => visitar(h, [...ancestros, { id: _id, collection: 'libraryNodes' }]));
  };
  raices.forEach((r) => visitar(r, [{ id: libId, collection: 'libraries' }]));
  return salida;
}

// Plano en esquema de la web (parent/order) → árbol anidado
function construirArbolWeb(nodes) {
  const items = new Map();
  for (const n of nodes) {
    const { ancestors, parent, order, ...resto } = n;
    items.set(n._id, { ...resto, hijos: [] });
  }
  const raices = [];
  for (const n of [...nodes].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const padre = items.get(n.parent?.id);
    (padre ? padre.hijos : raices).push(items.get(n._id));
  }
  return raices;
}

// Crea un nodo de árbol: nodo('effect', { name: '...', ... }, [hijos]).
// Por defecto lleva `tags: []` y `libraryTags: []`, como los nodos del SRD ya convertidos
//   · tags         → etiquetas propias del nodo (para que otros efectos lo apunten)
//   · libraryTags  → etiquetas con las que las ranuras encuentran este nodo como relleno
//                    (en el SRD, las razas llevan ['LoV', 'race']). Compruébalo con explorar.js.
const nodo = (type, props = {}, hijos = []) => ({ type, tags: [], libraryTags: [], ...props, hijos });

// Recorre el árbol (profundidad primero). fn(nodo, padre, indice)
function recorrer(raices, fn, padre = null) {
  raices.forEach((n, i) => { fn(n, padre, i); recorrer(n.hijos || [], fn, n); });
}
function buscar(raices, predicado) {
  const r = [];
  recorrer(raices, (n, padre) => { if (predicado(n)) r.push({ nodo: n, padre }); });
  return r;
}

// Copia un nodo real (con sus hijos) con IDs nuevos y cambios opcionales. La forma más segura de
// crear algo nuevo: parte de un nodo que la app ya acepta y cambia solo lo necesario.
function clonar(n, cambios = {}) {
  const { _id, hijos = [], ...resto } = n;
  return { ...resto, ...cambios, hijos: hijos.map((h) => clonar(h)) };
}

// Asigna un valor en una ruta con puntos: asignar(n, 'amount.calculation', '2')
function asignar(obj, ruta, valor) {
  const partes = ruta.split('.');
  let o = obj;
  for (const p of partes.slice(0, -1)) o = (o[p] ??= {});
  o[partes[partes.length - 1]] = valor;
}

// Texto del árbol para imprimir (sin icon/cache/ids), hasta `prof` niveles.
const RUIDO = new Set(['_id', 'hijos', 'root', 'left', 'right', 'parentId', 'ancestors', 'parent', 'order', 'icon', 'cache', 'type', 'name', 'color', 'searchable']);
function lineasArbol(raices, { prof = 3, ids = false } = {}) {
  const lineas = [];
  const rec = (lista, nivel) => {
    for (const n of lista) {
      const extra = Object.fromEntries(Object.entries(n).filter(([k]) => !RUIDO.has(k)));
      const resumen = JSON.stringify(extra);
      const sufijo = (n.hijos || []).length && nivel >= prof ? `  (+${n.hijos.length} hijos)` : '';
      lineas.push(`${'  '.repeat(nivel)}- ${n.type} ${n.name !== undefined ? JSON.stringify(n.name) : ''}${ids ? ` [${n._id}]` : ''} ${resumen.length > 160 ? `${resumen.slice(0, 160)}…` : resumen}${sufijo}`);
      if (nivel < prof) rec(n.hijos || [], nivel + 1);
    }
  };
  rec(raices, 0);
  return lineas;
}

module.exports = { nuevoId, idEstable, asignarIdsEstables, construirArbol, construirArbolWeb, aplanarWeb, aplanar, nodo, recorrer, buscar, clonar, asignar, lineasArbol };
