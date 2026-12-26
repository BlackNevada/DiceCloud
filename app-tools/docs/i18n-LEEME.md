# Catálogos i18n: qué falta y cómo hacerlo

La lógica de la Fase 1 ya está integrada en los scripts. Faltan solo los dos catálogos:

- `lib/i18n/es.js` y `lib/i18n/en.js` (hoy son stubs `module.exports = {};`).
- `docs/i18n-claves.json` es la lista completa de claves (174) con el **texto de referencia en español**.

## Qué hay que producir

1. `lib/i18n/es.js`: `module.exports = { ... }` con **las mismas claves y el mismo texto** de `docs/i18n-claves.json`.
2. `lib/i18n/en.js`: las mismas claves, traducidas al inglés.

## Reglas

- Mantener exactamente los marcadores `{0}`, `{1}`, ... (mismos números y mismo orden de sentido). Un test lo comprueba.
- Respetar los saltos de línea (`\n`) y los espacios iniciales de cada texto: son parte del formato de la salida.
- No traducir: comandos (`npm run ...`), opciones (`--solo`, `--lang`, `-y`), rutas, nombres de campos de Mongo/DiceCloud
  (`parentId`, `ancestors`, `libraryNodes`, ...), ni identificadores como `LOCAL_USER_ID`, `MONGO_URL`, `DRY_RUN`.
- Conservar los emojis (✅ ⚠️ ❌ → ▶).
- **En `es.js` las claves `import.v.*` deben conservar estos fragmentos literales**, porque los tests los comprueban:
  `esquema master`, `esquema local`, `parentId no coincide`, `parent/ancestors` / `cadena ancestors`.
- Para `en.js` basta con que las mismas claves existan; no hace falta imitar esos fragmentos.

## Verificación

```fish
npm test                      # debe quedar todo en verde (10 previos + 8 de i18n)
npm run diag:menu             # español
DC_LANG=en npm run diag:menu  # inglés
npm run diag:menu -- --lang=en
```
