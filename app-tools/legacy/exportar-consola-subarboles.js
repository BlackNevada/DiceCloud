(async () => {
  const DELAY_MS = 1000; // pause between folders, be nice to the server

  const db = Meteor.connection._mongo_livedata_collections;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Subscribe and wait until the data has arrived
  const subscribe = (...args) => new Promise((resolve, reject) => {
    const handle = Meteor.subscribe(...args, {
      onReady: () => resolve(handle),
      onStop: (err) => err && reject(err),
    });
  });

  // Download one library's full nodes
  async function downloadLibrary(libraryId) {
    const handles = [await subscribe('libraryNodes', libraryId)];
    await sleep(DELAY_MS);
    const topLevel = db.libraryNodes.find({ 'parent.id': libraryId }).fetch();
    for (const node of topLevel) {
      handles.push(await subscribe('libraryNode', node._id));
      handles.push(await subscribe('descendantLibraryNodes', node._id));
      await sleep(DELAY_MS);
    }
    const nodes = db.libraryNodes.find({ 'ancestors.0.id': libraryId }).fetch();
    handles.forEach((h) => h.stop());
    return nodes;
  }

  // Save data as a JSON file
  function save(data, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    link.download = `${name}.json`;
    link.click();
  }

  const match = location.pathname.match(/^\/library\/(\w+)/);

  if (match) {
    // ---- Single library mode ----
    const libraryId = match[1];
    await subscribe('library', libraryId);
    const library = db.libraries.findOne(libraryId);
    console.log(`Downloading library: ${library.name}`);
    const nodes = await downloadLibrary(libraryId);
    save({ library, nodes }, library.name);
    console.log(`Done: ${nodes.length} nodes`);
  } else {
    // ---- Collection mode ----
    await subscribe('libraries');
    const words = (prompt('Collection name (part of it is fine):') || '').toLowerCase().split(/\s+/);
    const collection = db.libraryCollections.find().fetch()
      .find((c) => words.every((w) => c.name.toLowerCase().includes(w)));
    if (!collection) return console.error('Collection not found (are you subscribed to it?)');

    const libraries = db.libraries.find({ _id: { $in: collection.libraries } }).fetch();
    console.log(`Downloading collection: ${collection.name} (${libraries.length} libraries)`);

    const output = { collection, libraries, nodes: [] };
    for (const lib of libraries) {
      const nodes = await downloadLibrary(lib._id);
      console.log(`${lib.name}: ${nodes.length} nodes`);
      output.nodes.push(...nodes);
    }
    save(output, collection.name);
    console.log(`Done: ${output.nodes.length} nodes total`);
  }
})();