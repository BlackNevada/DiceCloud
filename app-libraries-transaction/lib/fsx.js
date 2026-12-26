// Utilidades de archivos compartidas.
const fs = require('fs');
const path = require('path');

// Nombre de archivo seguro (quita caracteres inválidos y los invisibles que traen algunos nombres)
const safeName = (s) =>
  String(s).replace(/[/\\?%*:|"<>]/g, '-').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();

const leerJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// Escritura atómica: si el proceso se corta, nunca queda un JSON a medias
function escribirJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, p);
}

const listarJson = (dir) =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];

module.exports = { safeName, leerJson, escribirJson, listarJson };
