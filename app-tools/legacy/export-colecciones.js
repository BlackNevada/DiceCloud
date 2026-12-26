(() => {
  const C = Meteor.connection._mongo_livedata_collections;
  const cols = C.libraryCollections.find().fetch();
  const blob = new Blob([JSON.stringify(cols, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'colecciones.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  console.log(`Descargadas ${cols.length} colecciones`);
})();