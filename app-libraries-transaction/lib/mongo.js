// Conexión a Mongo y validación del usuario local, compartidas por los importadores y el diagnóstico.
const { MongoClient } = require('mongodb');
const { mongo, localUserId } = require('../config');
const { t } = require('./i18n');

async function conMongo(fn) {
  const client = new MongoClient(mongo.url, { serverSelectionTimeoutMS: 5000 }); // falla rápido si Meteor/Mongo no está corriendo
  await client.connect();
  try {
    return await fn(client.db(mongo.db));
  } finally {
    await client.close();
  }
}

// true si LOCAL_USER_ID existe en tu base local; si no, explica qué falta
async function usuarioLocalValido(db) {
  if (!localUserId) {
    const users = await db.collection('users')
      .find({}, { projection: { username: 1, 'emails.address': 1 } }).limit(10).toArray();
    console.log(t('mongo.faltaUsuarioId'));
    users.forEach((u) => console.log(` - ${u._id}  ${u.username || u.emails?.[0]?.address || ''}`));
    console.log(t('mongo.ejemploUsuarioId'));
    return false;
  }
  const existe = await db.collection('users').findOne({ _id: localUserId }, { projection: { _id: 1 } });
  if (!existe) {
    console.error(t('mongo.usuarioNoExiste', localUserId));
    return false;
  }
  return true;
}

module.exports = { conMongo, usuarioLocalValido };
