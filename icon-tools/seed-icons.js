import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';

const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:3011/meteor';
const [,, spriteArg, metaArg] = process.argv;

if (!spriteArg) {
  console.error('Uso: node seed-icons.js <sprite.json> [metadata.json]');
  process.exit(1);
}

function extractShape(iconData) {
  const candidates = [];

  if (Array.isArray(iconData?.path)) {
    candidates.push(...iconData.path);
  } else if (iconData?.path) {
    candidates.push(iconData.path);
  }

  const groups = Array.isArray(iconData?.g)
    ? iconData.g
    : iconData?.g
      ? [iconData.g]
      : [];

  for (const group of groups) {
    if (Array.isArray(group?.path)) {
      candidates.push(...group.path);
    } else if (group?.path) {
      candidates.push(group.path);
    }
  }

  const match = candidates.find(
    (p) => typeof p?._attributes?.d === 'string' && p._attributes.d.trim().length > 0
  );
  return match ? match._attributes.d : null;
}

const sprite = JSON.parse(fs.readFileSync(path.resolve(spriteArg), 'utf8'));
const metadata = metaArg ? JSON.parse(fs.readFileSync(path.resolve(metaArg), 'utf8')) : {};

const rawSymbols = sprite?.svg?.symbol ?? [];
const symbols = Array.isArray(rawSymbols) ? rawSymbols : [rawSymbols];

const docs = [];
for (const iconData of symbols) {
  const name = iconData?._attributes?.id;
  const shape = extractShape(iconData);
  if (!name || !shape) continue;

  const meta = metadata[name] || {};
  docs.push({
    _id: crypto.randomBytes(9).toString('base64url'),
    name,
    shape,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    description: typeof meta.description === 'string' ? meta.description : ''
  });
}

const client = new MongoClient(MONGO_URL);
try {
  await client.connect();
  const db = client.db();
  const collection = db.collection('icons');

  // Evita duplicados si corres el script más de una vez
  for (const doc of docs) {
    await collection.updateOne(
      { name: doc.name },
      { $setOnInsert: doc },
      { upsert: true }
    );
  }

  console.log(`Procesados ${docs.length} íconos en ${db.databaseName}.icons`);
} finally {
  await client.close();
}