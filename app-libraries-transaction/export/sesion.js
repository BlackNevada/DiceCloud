// Utilidades de sesión Playwright compartidas por run-export.js (Fase 2) y
// diagnostico/esquema/descendientes.js (Fase 4).
// Node puro: este archivo NO se inyecta en la página.
const { firefox } = require('playwright');
const { t } = require('../lib/i18n');

async function lanzarNavegador(config) {
  return firefox.launchPersistentContext(config.paths.perfilFirefox, { headless: false });
}

async function esperarSesion(page, config) {
  const t0 = Date.now();
  let avisado = false;
  while (Date.now() - t0 < config.web.loginWaitMs) {
    const ok = await page.evaluate(() => typeof Meteor !== 'undefined' && !!Meteor.userId()).catch(() => false);
    if (ok) return;
    if (!avisado) {
      console.log(t('sesion.iniciaSesion'));
      avisado = true;
    }
    await page.waitForTimeout(2000).catch(() => {});
  }
  throw new Error(t('sesion.sinSesion'));
}

// Inyecta un script (texto) dentro de un IIFE en la página.
async function inyectar(page, script) {
  return page.evaluate(`(() => { ${script}\n})()`);
}

module.exports = { lanzarNavegador, esperarSesion, inyectar };