// Conversión de un export de la web (ancestors/parent/order) al esquema local (root/left/right).
// Función pura: no toca disco ni Mongo.

const esEsquemaNuevo = (nodes) => nodes.length > 0 && nodes.every((n) => n.root && !n.ancestors);

function convertir({ library, libraryNodes }) {
  const libId = library._id;
  const porId = new Map(libraryNodes.map((n) => [n._id, n]));
  const hijos = new Map();
  const raices = [];
  const problemas = [];

  for (const n of libraryNodes) {
    const p = n.parent;
    if (!p) { problemas.push(`${n._id}: sin parent`); continue; }
    if (p.id === libId) raices.push(n);
    else if (porId.has(p.id)) {
      if (!hijos.has(p.id)) hijos.set(p.id, []);
      hijos.get(p.id).push(n);
    } else problemas.push(`${n._id}: padre ${p.id} no existe en el archivo`);
  }

  const porOrden = (a, b) => (a.order ?? 0) - (b.order ?? 0);
  raices.sort(porOrden);
  for (const lista of hijos.values()) lista.sort(porOrden);

  // Recorrido en profundidad (iterativo): left al entrar, right al salir
  let contador = 1;
  const pos = new Map();
  const pila = raices.slice().reverse().map((nodo) => ({ nodo, salida: false }));
  while (pila.length) {
    const { nodo, salida } = pila.pop();
    if (salida) { pos.get(nodo._id).right = contador++; continue; }
    pos.set(nodo._id, { left: contador++, right: null });
    pila.push({ nodo, salida: true });
    const lista = hijos.get(nodo._id) || [];
    for (let i = lista.length - 1; i >= 0; i--) pila.push({ nodo: lista[i], salida: false });
  }

  const nuevos = [];
  for (const n of libraryNodes) {
    const p = pos.get(n._id);
    if (!p) { problemas.push(`${n._id}: no alcanzable desde la raíz (huérfano o ciclo)`); continue; }
    const { ancestors, parent, order, ...resto } = n;
    // El padre se conserva como parentId (los hijos directos de la librería no llevan parentId)
    const conPadre = parent && parent.id !== libId ? { parentId: parent.id } : {};
    nuevos.push({ ...resto, ...conPadre, root: { collection: 'libraries', id: libId }, left: p.left, right: p.right });
  }
  nuevos.sort((a, b) => a.left - b.left);

  // Validaciones
  const usados = new Set();
  for (const n of nuevos) {
    if (!(n.left < n.right)) problemas.push(`${n._id}: left >= right`);
    usados.add(n.left); usados.add(n.right);
  }
  if (usados.size !== nuevos.length * 2) problemas.push('números left/right repetidos');
  for (const n of libraryNodes) {
    if (n.parent && n.parent.id !== libId) {
      const hijo = pos.get(n._id), padre = pos.get(n.parent.id);
      if (hijo && padre && !(padre.left < hijo.left && hijo.right < padre.right)) {
        problemas.push(`${n._id}: fuera del rango de su padre`);
      }
    }
  }
  return { nuevos, problemas };
}

module.exports = { convertir, esEsquemaNuevo };
