// Served by her server at /ext/main.js and injected into WhatsApp Web by the
// extension shell. Editing this file + deploying = updating the extension.
// Must stay plain JS that runs on Chrome 109. It may be injected again into
// the same tab (every update), so it tears down its previous copy first.
(function () {
  // Bump this, deploy, and watch the badge change on her PC.
  var VERSION = 1;
  // Replaced by the server: true when her device cookie came with the request.
  var DEVICE_OK = __JANNA_DEVICE__;

  // Same contract as web/src/shared/i18n.ts: she always sees Russian; the
  // English is a developer-only switch (localStorage 'janna-ext-lang' = 'en'
  // on web.whatsapp.com).
  var DICT = {
    'Тест расширения': 'Extension test',
    'версия {v}': 'version {v}',
    'приложение подключено': 'app connected',
    'приложение не подключено': 'app not connected',
  };
  var LANG = 'ru';
  try { if (localStorage.getItem('janna-ext-lang') === 'en') LANG = 'en'; } catch (e) { /* ignore */ }
  function t(ru, vars) {
    var s = (LANG === 'en' && DICT[ru]) || ru;
    if (vars) for (var k in vars) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  }

  if (typeof window.__jannaExtTeardown === 'function') {
    try { window.__jannaExtTeardown(); } catch (e) { /* ignore */ }
  }

  var el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText = [
    'position:fixed', 'left:16px', 'bottom:16px', 'z-index:2147483647',
    'padding:12px 18px', 'border-radius:14px',
    'font:600 18px/1.3 system-ui,"Segoe UI",Roboto,sans-serif',
    'color:#fff', 'box-shadow:0 4px 16px rgba(0,0,0,.25)',
    'background:' + (DEVICE_OK ? '#15803d' : '#b45309'),
    'pointer-events:none',
  ].join(';');
  el.textContent =
    t('Тест расширения') + ' · ' + t('версия {v}', { v: VERSION }) + ' · ' +
    (DEVICE_OK ? t('приложение подключено') : t('приложение не подключено'));
  (document.body || document.documentElement).appendChild(el);

  window.__jannaExtTeardown = function () {
    if (el.parentNode) el.parentNode.removeChild(el);
  };
})();
