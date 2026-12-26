import fs from 'node:fs';
import path from 'node:path';

const [,, spriteArg, outArg = 'metadata.json'] = process.argv;

if (!spriteArg) {
  console.error('Uso: node build-metadata.js <ruta/a/sprite.json> [ruta/de/salida.json]');
  process.exit(1);
}

const spritePath = path.resolve(spriteArg);
const outPath = path.resolve(outArg);
const raw = JSON.parse(fs.readFileSync(spritePath, 'utf8'));

const symbols = raw?.svg?.symbol ?? [];
const list = Array.isArray(symbols) ? symbols : [symbols];

const metadata = {};
let skipped = 0;

for (const iconData of list) {
  const name = iconData?._attributes?.id;
  if (!name) {
    skipped++;
    continue;
  }

  // Revisa si existe al menos un path con atributo `d` (útil si luego ajustas importIcons.js)
  const paths = Array.isArray(iconData.path)
    ? iconData.path
    : iconData.path
      ? [iconData.path]
      : [];
  const hasPathD = paths.some((p) => Boolean(p?._attributes?.d));

  if (!hasPathD) {
    skipped++;
  }

  const tags = name
    .split('-')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  metadata[name] = {
    tags,
    description: tags.join(' ')
  };
}

fs.writeFileSync(outPath, JSON.stringify(metadata, null, 2), 'utf8');
console.log(`Generados ${Object.keys(metadata).length} registros en ${outPath} (sin path.d directo: ${skipped})`);