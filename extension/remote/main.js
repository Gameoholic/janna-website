// Served by her server at /ext/main.js and injected into WhatsApp Web by the
// extension shell. Editing this file + deploying = updating the extension.
// Must stay plain JS that runs on Chrome 109. It may be injected again into
// the same tab (every update, and once a day when the token rotates), so it
// tears down its previous copy first.
//
// Step 2 (docs/EXTENSION.md): every photo, video and voice message gets a
// round «В приложение» button beside its bubble. Tap → folder picker (a
// minimal copy of web/src/shared/Picker, last folder preselected) → upload
// into Файлы → «Сохранено в …» right there on the button (P2).
//
// FRAGILITY: everything touching WhatsApp's DOM is reverse-engineered and
// WILL break when WhatsApp changes its markup. Detection uses structural
// signals only (data-id rows, data-icon names, blob: media, <audio>/<video>),
// never generated class names, and all of it lives in the WA block below.
// Our own UI is styled with element.style only (no <style> tags) so
// WhatsApp's page CSP can't block it.
//
// SELF-REPORTING: it can't be debugged on her PC, so it reports to her
// server (POST /ext/diag → /dev "WhatsApp extension reports"): a boot line,
// a summary of what it found ~20s after load, and every error with its
// stack. Never message text. Dev-only: localStorage 'janna-ext-debug' = '1'
// on web.whatsapp.com outlines detected messages and shows live counts.
(function () {
  var VERSION = 5;
  // Replaced by the server (routes/ext.ts):
  var DEVICE_OK = __JANNA_DEVICE__;        // her device cookie came with the fetch
  var TOKEN = '__JANNA_EXT_TOKEN__';       // per-device API token, rotates daily (extAuth.ts)
  var ORIGIN = '__JANNA_ORIGIN__';         // her server, e.g. https://app.jannawebsite.online

  // ---- Self-reporting (first, so even a crash below gets reported) --------
  var reportedErrors = 0;
  var errorLog = [];
  function report(type, data) {
    try {
      var body = { type: type, v: VERSION, page: location.pathname, data: data };
      fetch(ORIGIN + '/ext/diag?t=' + encodeURIComponent(TOKEN), {
        method: 'POST', body: JSON.stringify(body), credentials: 'omit', keepalive: true,
      }).catch(function () { /* nothing more we can do */ });
    } catch (e) { /* ignore */ }
  }
  function reportError(stage, e) {
    var msg = (e && e.message) || String(e);
    errorLog.push(stage + ': ' + msg);
    if (errorLog.length > 20) errorLog.shift();
    try { console.warn('[janna-ext] ' + stage, e); } catch (x) { /* ignore */ }
    if (reportedErrors++ >= 15) return; // per inject: don't flood
    report('error', { stage: stage, message: msg.slice(0, 500), stack: String((e && e.stack) || '').slice(0, 2000) });
  }
  // Wraps a function so an exception is reported instead of killing the script.
  function guard(stage, fn) {
    return function () {
      try { return fn.apply(this, arguments); } catch (e) { reportError(stage, e); }
    };
  }

  try { main(); } catch (e) { reportError('init', e); }

  function main() {
  // ===================================================================
  // LOOK — every visual choice for the button is here. Swap freely.
  // Variant C from the mockup: a round icon beside the bubble, sized and
  // shadowed like WhatsApp's own round side buttons, but in our own colour
  // and always visible (not only on hover).
  // ===================================================================
  var LOOK = {
    size: 46,                 // button diameter, px
    gap: 52,                  // bubble edge → our button. WhatsApp shows its own
                              // round forward button ~8–40px out on hover; this
                              // keeps ours clear of it so they can't be mis-tapped.
    bg: '#2B5FD9',            // our accent (tokens.css --accent): distinct from WA green
    bgHover: '#2350BB',
    icon: '#FFFFFF',
    busyBg: '#E4EBFB',
    busyIcon: '#2B5FD9',
    okBg: '#1F7A46',          // tokens.css --ok
    errBg: '#C6373C',         // tokens.css --danger
    shadow: '0 1px 3px rgba(11,20,26,.25)', // WhatsApp's floating-button shadow
    tagFont: '600 13px "Segoe UI",Helvetica,Arial,sans-serif',
    tagColor: '#1F7A46',
    tagBg: '#FFFFFF',
    font: '"Segoe UI",Helvetica,Arial,sans-serif',
    // Picker + toast use the app's own tokens (tokens.css) so it feels like Файлы.
    pickBg: '#E9E3D2', card: '#FFFFFF', text: '#1D2430', muted: '#5B6472',
    line: '#C7BC9E', accentSoft: '#E4EBFB',
  };

  // ===================================================================
  // WA — every WhatsApp-specific signal. Structural only; fix here first.
  // ===================================================================
  var WA = {
    // Message rows, tried in order until one finds something.
    // 1) data-id holding a chat JID ("false_123@c.us_3EB0…", "…@g.us…", "…@lid…").
    dataId: '[data-id]',
    dataIdRe: /@(c\.us|g\.us|lid|s\.whatsapp\.net|newsletter|broadcast)|^(true|false)_/,
    // 2) WhatsApp's long-standing message classes. 3) list rows in the open chat.
    rowFallbacks: ['.message-in, .message-out', '#main [role="row"]', '[role="application"] [role="row"]'],
    // data-icon names → kind. Matched against every data-icon in the row.
    docIconRe: /^doc|document|pdf|^file|attach/i,
    // Documents: WhatsApp puts the file name in a title="…" attribute, and
    // shows the size ("2 МБ", "340 kB") — used to tell documents from links.
    fileTitleRe: /^[^\/\\@]{1,200}\.[A-Za-z0-9]{1,6}$/,
    fileSizeRe: /\d\s?(Б|КБ|кБ|МБ|ГБ|B|KB|kB|MB|GB)(?![A-Za-zА-Яа-я])/,
    voiceIconRe: /audio|ptt|voice|mic/i,
    videoIconRe: /video|media-play|gif|play-video/i,
    voiceLabelRe: /голосов|аудио|voice|audio/i,
    videoLabelRe: /видео|video/i,
    // Buttons that start a voice message / WhatsApp's own "not downloaded yet" arrow.
    playIconRe: /play/i,
    downloadIconRe: /download/i,
    // The media viewer's close button (outside any message row).
    viewerClose: '[data-icon="x-viewer"],[data-icon="x"],[data-icon*="close"],[aria-label="Закрыть"],[aria-label="Close"]',
    // "[14:11, 05.12.2026] Лена: " — present on many messages (captions, text).
    prePlain: '[data-pre-plain-text]',
  };

  // Same contract as web/src/shared/i18n.ts: she always sees Russian; the
  // English is a developer-only switch (localStorage 'janna-ext-lang' = 'en'
  // on web.whatsapp.com).
  var DICT = {
    'Тест расширения': 'Extension test',
    'версия {v}': 'version {v}',
    'приложение не подключено': 'app not connected',
    'В приложение': 'To the app',
    'Куда сохранить?': 'Where to save?',
    'Фото': 'Photo',
    'Видео': 'Video',
    'Голосовое сообщение': 'Voice message',
    'Файл': 'File',
    'Выберите папку': 'Choose a folder',
    'Закрыть': 'Close',
    'Загрузка…': 'Loading…',
    'Папок пока нет.': 'No folders yet.',
    'Новая папка': 'New folder',
    'Название папки': 'Folder name',
    'Создать': 'Create',
    'Отмена': 'Cancel',
    'Сохранить в «{name}»': 'Save to “{name}”',
    'Выберите папку из списка.': 'Choose a folder from the list.',
    'Сохраняю…': 'Saving…',
    'Сохранено в «{name}»': 'Saved to “{name}”',
    'Уже сохранено в «{name}»': 'Already saved to “{name}”',
    'Открыть': 'Open',
    'Не получилось': 'Failed',
    'Не получилось загрузить папки.': 'Could not load folders.',
    'Не получилось создать папку.': 'Could not create the folder.',
    'Не получилось сохранить. Попробуйте ещё раз.': 'Could not save. Please try again.',
    'Не получилось взять файл из WhatsApp. Откройте его в WhatsApp и попробуйте ещё раз.':
      'Could not get the file from WhatsApp. Open it in WhatsApp and try again.',
    'Нет связи с приложением. Проверьте интернет и попробуйте ещё раз.':
      'No connection to the app. Check the internet and try again.',
    'Файл ещё сохраняется, подождите.': 'Still saving, please wait.',
  };
  var LANG = 'ru';
  try { if (localStorage.getItem('janna-ext-lang') === 'en') LANG = 'en'; } catch (e) { /* ignore */ }
  var DEBUG = false;
  try { DEBUG = localStorage.getItem('janna-ext-debug') === '1'; } catch (e) { /* ignore */ }
  function t(ru, vars) {
    var s = (LANG === 'en' && DICT[ru]) || ru;
    if (vars) for (var k in vars) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  }
  var ERR_SAVE = 'Не получилось сохранить. Попробуйте ещё раз.';
  var ERR_GRAB = 'Не получилось взять файл из WhatsApp. Откройте его в WhatsApp и попробуйте ещё раз.';
  var ERR_NET = 'Нет связи с приложением. Проверьте интернет и попробуйте ещё раз.';

  // ---- Previous copy out ------------------------------------------------
  if (typeof window.__jannaExtTeardown === 'function') {
    try { window.__jannaExtTeardown(); } catch (e) { /* ignore */ }
  }
  var cleanups = [];
  var dead = false;
  window.__jannaExtTeardown = function () {
    dead = true;
    for (var i = 0; i < cleanups.length; i++) { try { cleanups[i](); } catch (e) { /* ignore */ } }
    cleanups = [];
  };

  report('boot', {
    deviceOk: !!DEVICE_OK, hasToken: !!TOKEN, debug: DEBUG,
    chrome: (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || '?',
    lang: document.documentElement.getAttribute('lang') || '',
    readyState: document.readyState,
    viewport: window.innerWidth + 'x' + window.innerHeight,
  });

  // ---- Tiny DOM helpers ---------------------------------------------------
  function h(tag, css, text) {
    var el = document.createElement(tag);
    if (css) el.style.cssText = css;
    if (text != null) el.textContent = text;
    return el;
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgIcon(kind, color, px) {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('width', px); s.setAttribute('height', px); s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', color);
    s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.style.cssText = 'display:block;pointer-events:none';
    function path(d, w) { var p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); p.setAttribute('stroke-width', w); s.appendChild(p); }
    if (kind === 'save') path('M12 4v11M7 10l5 5 5-5M5 20h14', '2.6');
    else if (kind === 'ok') path('M5 12.5l4.5 4.5L19 7', '3');
    else if (kind === 'err') { path('M12 6v8', '3'); path('M12 18.5v.01', '3.4'); }
    else if (kind === 'busy') {
      // SMIL spinner: animates without any CSS (page CSP can't touch it).
      var c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '8');
      c.setAttribute('stroke-width', '3'); c.setAttribute('stroke-dasharray', '34 50');
      var a = document.createElementNS(SVGNS, 'animateTransform');
      a.setAttribute('attributeName', 'transform'); a.setAttribute('type', 'rotate');
      a.setAttribute('from', '0 12 12'); a.setAttribute('to', '360 12 12');
      a.setAttribute('dur', '0.9s'); a.setAttribute('repeatCount', 'indefinite');
      c.appendChild(a); s.appendChild(c);
    }
    return s;
  }
  function waitFor(fn, timeoutMs) {
    var start = Date.now();
    return new Promise(function (resolve) {
      (function tick() {
        var v = null;
        try { v = fn(); } catch (e) { v = null; }
        if (v) return resolve(v);
        if (dead || Date.now() - start > timeoutMs) return resolve(null);
        setTimeout(tick, 150);
      })();
    });
  }
  function clickEl(el) {
    if (!el) return;
    var target = el.closest('button,[role="button"]') || el;
    target.click();
  }
  function rectOf(el) { return el.getBoundingClientRect(); }

  // ---- Remembered state (WhatsApp's localStorage, our own keys) ----------
  function loadJSON(key, dflt) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? dflt : v; } catch (e) { return dflt; }
  }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  var SAVED_KEY = 'janna-ext-saved';      // { msgId: { f: folderName, at: ts } }
  var LAST_KEY = 'janna-ext-last-folder'; // folder id she picked last
  function getSaved(id) { return id ? loadJSON(SAVED_KEY, {})[id] || null : null; }
  function setSaved(id, folderName) {
    if (!id) return;
    var all = loadJSON(SAVED_KEY, {});
    all[id] = { f: folderName, at: Date.now() };
    var keys = Object.keys(all);
    if (keys.length > 2000) { // keep it bounded: drop the oldest
      keys.sort(function (a, b) { return all[a].at - all[b].at; });
      for (var i = 0; i < keys.length - 2000; i++) delete all[keys[i]];
    }
    saveJSON(SAVED_KEY, all);
  }

  // ---- Not connected: keep step 1's orange badge so Daniel sees why -------
  if (!DEVICE_OK || !TOKEN) {
    var badge = h('div',
      'position:fixed;left:16px;bottom:16px;z-index:2147483647;padding:12px 18px;border-radius:14px;' +
      'font:600 18px/1.3 ' + LOOK.font + ';color:#fff;background:#b45309;box-shadow:0 4px 16px rgba(0,0,0,.25);pointer-events:none',
      t('Тест расширения') + ' · ' + t('версия {v}', { v: VERSION }) + ' · ' + t('приложение не подключено'));
    badge.setAttribute('role', 'status');
    (document.body || document.documentElement).appendChild(badge);
    cleanups.push(function () { badge.remove(); });
    return;
  }

  // ---- Her API -------------------------------------------------------------
  function api(method, path, body, contentType) {
    var headers = { 'X-Janna-Ext': TOKEN };
    if (contentType) headers['Content-Type'] = contentType;
    return fetch(ORIGIN + '/api' + path, { method: method, headers: headers, body: body, credentials: 'omit' })
      .catch(function (e) { reportError('api ' + method + ' ' + path.split('?')[0], e); throw new Error(ERR_NET); })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) {
            reportError('api ' + method + ' ' + path.split('?')[0], new Error('HTTP ' + r.status + ' ' + ((j && j.message) || '')));
            throw new Error((j && j.message) || ERR_SAVE);
          }
          return j;
        });
      });
  }
  // Same cut-off as web/src/shared/api.ts LARGE_FILE_THRESHOLD (Cloudflare's ~100MB cap).
  var LARGE = 80 * 1024 * 1024;
  function upload(blob, name, folderId) {
    var q = '?folderId=' + encodeURIComponent(folderId);
    if (blob.size < LARGE) {
      var fd = new FormData();
      fd.append('files', blob, name); // server re-decodes the name (fixUploadName) — Cyrillic-safe
      return api('POST', '/upload' + q, fd);
    }
    return api('POST', '/uploads/init', JSON.stringify({ name: name, size: blob.size }), 'application/json')
      .then(function (init) {
        var i = 0;
        function next() {
          if (i >= init.totalChunks) {
            return api('POST', '/upload/chunked' + q, JSON.stringify({ uploadId: init.uploadId }), 'application/json');
          }
          var part = blob.slice(i * init.chunkSize, Math.min((i + 1) * init.chunkSize, blob.size));
          var idx = i++;
          return api('POST', '/uploads/' + init.uploadId + '/chunk/' + idx, part, 'application/octet-stream').then(next);
        }
        return next().catch(function (e) {
          api('POST', '/uploads/' + init.uploadId + '/abort').catch(function () { /* ignore */ });
          throw e;
        });
      });
  }

  // ---- File names: Russian, with the message's date when WhatsApp gives it --
  var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа',
                'сентября', 'октября', 'ноября', 'декабря'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function messageInfo(msgEl) {
    var pp = msgEl.querySelector(WA.prePlain);
    var raw = pp ? pp.getAttribute('data-pre-plain-text') || '' : '';
    var m = /\[(\d{1,2}):(\d{2}),\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\]\s*([^:]*):?/.exec(raw);
    if (m) return { date: new Date(+m[5], +m[4] - 1, +m[3], +m[1], +m[2]), who: (m[6] || '').trim() };
    return { date: new Date(), who: '' };
  }
  var EXT = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/3gpp': '.3gp',
    'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.m4a',
    'audio/amr': '.amr', 'audio/wav': '.wav', 'audio/webm': '.webm',
  };
  var DEFAULT_EXT = { photo: '.jpg', video: '.mp4', voice: '.ogg', document: '' };
  // Always Russian (these are her files, not UI): «Голосовое сообщение — Лена — 5 декабря 2026, 14.32.ogg»
  var KIND_FILE = { photo: 'Фото', video: 'Видео', voice: 'Голосовое сообщение', document: 'Файл' };
  function cleanName(s) { return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 180); }
  function fileName(kind, msgEl, blob) {
    // Documents keep the sender's original name (Cyrillic is fine: the server
    // re-decodes multipart names, fixUploadName).
    if (kind === 'document' && cleanName(blob.jannaName)) {
      var orig = cleanName(blob.jannaName);
      var t0 = (blob.type || '').split(';')[0].trim().toLowerCase();
      return /\.[A-Za-z0-9]{1,6}$/.test(orig) ? orig : orig + (EXT[t0] || '');
    }
    var info = messageInfo(msgEl);
    var d = info.date;
    var when = d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + d.getHours() + '.' + pad(d.getMinutes());
    var type = (blob.type || '').split(';')[0].trim().toLowerCase();
    var ext = EXT[type] || DEFAULT_EXT[kind];
    var who = info.who.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 40);
    return KIND_FILE[kind] + (who ? ' — ' + who : '') + ' — ' + when + ext;
  }

  // ---- Finding message rows and media (structural signals only) -------------
  var rowStrategy = '';
  function outermost(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i], nested = false;
      for (var p = el.parentElement; p; p = p.parentElement) {
        if (p.__jannaRowMark) { nested = true; break; }
      }
      if (!nested) { el.__jannaRowMark = true; out.push(el); }
    }
    for (var j = 0; j < list.length; j++) list[j].__jannaRowMark = false;
    return out;
  }
  function findRows() {
    var all = document.querySelectorAll(WA.dataId), matched = [];
    for (var i = 0; i < all.length; i++) {
      if (WA.dataIdRe.test(all[i].getAttribute('data-id') || '') && !all[i].closest('[data-janna-ext]')) matched.push(all[i]);
    }
    if (matched.length) { rowStrategy = 'data-id'; return outermost(matched); }
    for (var k = 0; k < WA.rowFallbacks.length; k++) {
      var els = document.querySelectorAll(WA.rowFallbacks[k]);
      if (els.length) { rowStrategy = WA.rowFallbacks[k]; return outermost(Array.prototype.slice.call(els)); }
    }
    rowStrategy = 'none';
    return [];
  }
  var anonId = 0;
  function rowId(row) {
    var src = WA.dataIdRe.test(row.getAttribute('data-id') || '') ? row : row.querySelector('[data-id]') || row.closest('[data-id]');
    var v = src ? src.getAttribute('data-id') : '';
    if (v) return v;
    if (!row.__jannaAnon) row.__jannaAnon = 'anon-' + (++anonId); // this session only; no saved state
    return row.__jannaAnon;
  }
  function iconsIn(root) {
    var out = [], els = root.querySelectorAll('[data-icon]');
    for (var i = 0; i < els.length; i++) out.push(els[i]);
    return out;
  }
  function firstIcon(root, re, notRe) {
    var icons = iconsIn(root);
    for (var i = 0; i < icons.length; i++) {
      var n = icons[i].getAttribute('data-icon') || '';
      if (re.test(n) && !(notRe && notRe.test(n))) return icons[i];
    }
    return null;
  }
  function labelled(root, re) {
    var els = root.querySelectorAll('[aria-label]');
    for (var i = 0; i < els.length; i++) if (re.test(els[i].getAttribute('aria-label') || '')) return els[i];
    return null;
  }
  // Visible media in a row: <img> or a background-image with a blob:/data: source.
  function bgUrl(el) {
    var s = el.getAttribute('style') || '';
    var m = /background-image:\s*url\(["']?((?:blob:|data:image)[^"')]+)/.exec(s);
    return m ? m[1] : '';
  }
  function visuals(root) {
    var out = [];
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var src = imgs[i].getAttribute('src') || '';
      if (/^(blob:|data:image)/.test(src)) out.push({ el: imgs[i], src: src });
    }
    var styled = root.querySelectorAll('[style*="background-image"]');
    for (var j = 0; j < styled.length; j++) {
      var u = bgUrl(styled[j]);
      if (u) out.push({ el: styled[j], src: u });
    }
    return out;
  }
  function bigVisual(root) {
    var best = null, bestArea = 0, list = visuals(root);
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (v.el.closest('a[href^="http"]')) continue; // link previews
      var r = rectOf(v.el);
      if (r.width < 100 || r.height < 60) continue;   // emoji, avatars, quoted-reply thumbs
      var area = r.width * r.height;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  }
  // A file name shown in the row (WhatsApp's title="name.ext" on documents).
  function fileTitle(row) {
    var els = row.querySelectorAll('[title]');
    for (var i = 0; i < els.length; i++) {
      var v = (els[i].getAttribute('title') || '').trim();
      if (WA.fileTitleRe.test(v) && !/^https?:|^www\./i.test(v)) return { el: els[i], name: v };
    }
    return null;
  }
  // → { kind, anchor } or null. anchor = an element inside the media, for placing the button.
  function detect(row) {
    // Documents first (some document icons contain "audio"/"video" in their names).
    var docIcon = firstIcon(row, WA.docIconRe);
    var titled = fileTitle(row);
    if (docIcon || (titled && (firstIcon(row, WA.downloadIconRe) || WA.fileSizeRe.test(row.textContent || '')))) {
      if (docIcon || !row.querySelector('audio,video')) return { kind: 'document', anchor: (titled && titled.el) || docIcon };
    }
    var vIcon = firstIcon(row, WA.voiceIconRe);
    var audio = row.querySelector('audio');
    if (vIcon || audio) return { kind: 'voice', anchor: vIcon || audio };
    var vLabel = labelled(row, WA.voiceLabelRe);
    if (vLabel && row.querySelector('[role="slider"],input[type="range"]')) return { kind: 'voice', anchor: vLabel };
    var video = row.querySelector('video');
    var vidIcon = firstIcon(row, WA.videoIconRe, WA.voiceIconRe);
    var big = bigVisual(row);
    if (video || (vidIcon && big) || (big && labelled(row, WA.videoLabelRe))) {
      return { kind: 'video', anchor: (big && big.el) || video || vidIcon };
    }
    if (big) return { kind: 'photo', anchor: big.el };
    return null;
  }

  // ---- Getting the bytes out of WhatsApp -------------------------------------
  // WhatsApp decrypts media in the page and shows it from blob: URLs. Our
  // isolated world shares the page's origin, so it can fetch those blobs.
  function fetchBlob(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('blob ' + r.status);
      return r.blob();
    }).then(function (b) {
      if (!b || !b.size) throw new Error('empty blob');
      return b;
    });
  }
  function inRow(el) { return !!(el.closest('[data-id]') || el.closest('.message-in, .message-out')); }
  function ensureDownloaded(row) {
    var dl = firstIcon(row, WA.downloadIconRe);
    if (!dl) return Promise.resolve();
    clickEl(dl);
    return waitFor(function () { return !firstIcon(row, WA.downloadIconRe); }, 120000);
  }
  function snapshotOutside(kind) {
    var seen = {};
    outsideMedia(kind).forEach(function (m) { seen[m.src] = 1; });
    return seen;
  }
  function outsideMedia(kind) {
    var out = [];
    if (kind === 'video') {
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {
        var s = vids[i].getAttribute('src') || vids[i].currentSrc || '';
        if (/^blob:/.test(s) && !inRow(vids[i])) out.push({ el: vids[i], src: s });
      }
    } else {
      visuals(document.body).forEach(function (v) {
        if (/^blob:/.test(v.src) && !inRow(v.el)) out.push(v);
      });
    }
    return out;
  }
  function closeViewer() {
    var cands = document.querySelectorAll(WA.viewerClose);
    for (var i = 0; i < cands.length; i++) {
      if (!inRow(cands[i]) && !cands[i].closest('[data-janna-ext]')) { clickEl(cands[i]); return; }
    }
    var ev = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', ev));
  }
  function viaViewer(clickTarget, kind) {
    var before = snapshotOutside(kind);
    clickEl(clickTarget);
    return waitFor(function () {
      var list = outsideMedia(kind), best = null, bestArea = 0;
      for (var i = 0; i < list.length; i++) {
        if (before[list[i].src]) continue;
        var r = rectOf(list[i].el), a = r.width * r.height;
        if (a > bestArea) { best = list[i]; bestArea = a; }
      }
      return best;
    }, 30000).then(function (m) {
      if (!m) { closeViewer(); throw new Error('viewer: no new ' + kind + ' blob appeared'); }
      if (m.el.tagName === 'VIDEO') { try { m.el.pause(); } catch (e) { /* ignore */ } }
      return fetchBlob(m.src).then(function (b) { closeViewer(); return b; },
                                   function (e) { closeViewer(); throw e; });
    });
  }
  function grabPhoto(row) {
    return ensureDownloaded(row).then(function () {
      var v = bigVisual(row);
      if (!v) throw new Error('photo: no visual');
      // The bubble's blob can be a reduced preview, so the viewer (full size)
      // goes first; the bubble's own blob is the fallback.
      return viaViewer(v.el, 'photo').catch(function (e) {
        if (/^blob:/.test(v.src)) return fetchBlob(v.src);
        throw e;
      });
    });
  }
  function grabVideo(row) {
    return ensureDownloaded(row).then(function () {
      var inline = row.querySelector('video');
      var isrc = inline ? (inline.getAttribute('src') || inline.currentSrc || '') : '';
      if (/^blob:/.test(isrc)) return fetchBlob(isrc); // GIFs play inline
      var big = bigVisual(row);
      var target = (big && big.el) || firstIcon(row, WA.videoIconRe, WA.voiceIconRe);
      if (!target) throw new Error('video: no click target');
      return viaViewer(target, 'video');
    });
  }
  function grabVoice(row) {
    return ensureDownloaded(row).then(function () {
      var a = row.querySelector('audio');
      var asrc = a ? (a.getAttribute('src') || a.currentSrc || '') : '';
      if (/^blob:/.test(asrc)) return fetchBlob(asrc);
      // WhatsApp makes the <audio> only when it plays: start it, take the
      // file, stop it again at once.
      var known = {};
      var all = document.querySelectorAll('audio');
      for (var i = 0; i < all.length; i++) known[all[i].getAttribute('src') || all[i].currentSrc || ''] = 1;
      var play = firstIcon(row, WA.playIconRe) || labelled(row, /воспроизв|play/i);
      if (!play) throw new Error('voice: no play button');
      clickEl(play);
      return waitFor(function () {
        var list = document.querySelectorAll('audio');
        for (var j = 0; j < list.length; j++) {
          var s = list[j].getAttribute('src') || list[j].currentSrc || '';
          if (/^blob:/.test(s) && (!known[s] || !list[j].paused)) return list[j];
        }
        return null;
      }, 15000).then(function (audio) {
        if (!audio) throw new Error('voice: no <audio> appeared after play (' + document.querySelectorAll('audio').length + ' audio els)');
        try { audio.pause(); audio.currentTime = 0; } catch (e) { /* ignore */ }
        return fetchBlob(audio.getAttribute('src') || audio.currentSrc);
      });
    });
  }
  // Documents: WhatsApp's own download decrypts the file into a blob: URL
  // and clicks an <a download="name.ext" href="blob:…">. We listen for that
  // click (capture phase, on window), cancel the browser download, and take
  // the blob instead — keeping WhatsApp's original file name.
  // FRAGILE: only works if WhatsApp's anchor is attached to the document when
  // clicked (a detached anchor's click never reaches window). If it isn't,
  // the file lands in her Downloads as usual and we report it.
  function grabDocument(row) {
    var caught = null, handler;
    var titled = fileTitle(row);
    handler = function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (!a || caught) return;
      var href = a.getAttribute('href') || '';
      if (!/^blob:/.test(href) || !a.hasAttribute('download')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Start reading at once: WhatsApp may revoke the URL right after the click.
      caught = { blob: fetchBlob(href), name: a.getAttribute('download') || '' };
    };
    window.addEventListener('click', handler, true);
    function finish() { window.removeEventListener('click', handler, true); }
    var dl = firstIcon(row, WA.downloadIconRe);
    var clickTarget = (titled && titled.el) || firstIcon(row, WA.docIconRe);
    if (dl) clickEl(dl); else clickEl(clickTarget);
    return waitFor(function () { return caught || (dl && !firstIcon(row, WA.downloadIconRe) ? 'downloaded' : null); }, 120000)
      .then(function (r) {
        // The arrow only fetched it into WhatsApp's cache: now ask WhatsApp to "open/save" it.
        if (r === 'downloaded' && !caught) {
          clickEl(clickTarget);
          return waitFor(function () { return caught; }, 15000);
        }
        return caught;
      })
      .then(function (c) {
        finish();
        if (!c) throw new Error('document: WhatsApp download not intercepted (arrow ' + (dl ? 'present' : 'absent') + ')');
        return c.blob.then(function (b) {
          b.jannaName = c.name || (titled && titled.name) || '';
          return b;
        });
      }, function (e) { finish(); throw e; });
  }
  var GRAB = { photo: grabPhoto, video: grabVideo, voice: grabVoice, document: grabDocument };

  // ---- Placement: beside the bubble, inside the full-width row ----------------
  var mainPane = null;
  function chatPane() {
    if (mainPane && mainPane.isConnected) return mainPane;
    mainPane = document.getElementById('main') || document.querySelector('[role="application"]') || document.body;
    return mainPane;
  }
  // The host: the closest ancestor (or the row itself) that spans most of the chat pane,
  // so our button has room beside the bubble and isn't clipped.
  function hostOf(row) {
    var paneW = rectOf(chatPane()).width || window.innerWidth;
    var el = row.closest('[role="row"]') || row;
    for (var n = 0; el && n < 8; n++) {
      if (rectOf(el).width >= paneW * 0.6) return el;
      if (!el.parentElement || el.parentElement === document.body) break;
      el = el.parentElement;
    }
    return row;
  }
  // The bubble: the widest ancestor of the anchor that's still clearly narrower than the host.
  function bubbleOf(anchor, host) {
    var hostW = rectOf(host).width;
    var el = anchor;
    while (el.parentElement && el.parentElement !== host && rectOf(el.parentElement).width < hostW - 40) {
      el = el.parentElement;
    }
    return el;
  }

  // ---- Toast -------------------------------------------------------------
  var toastEl = null, toastTimer = 0;
  function toast(text) {
    if (!toastEl) {
      toastEl = h('div',
        'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:2147483647;max-width:560px;' +
        'padding:16px 22px;border-radius:16px;background:' + LOOK.text + ';color:#fff;' +
        'font:600 18px/1.35 ' + LOOK.font + ';box-shadow:0 4px 16px rgba(0,0,0,.3);text-align:center');
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('data-janna-ext', '1');
      document.body.appendChild(toastEl);
      cleanups.push(function () { if (toastEl) toastEl.remove(); toastEl = null; });
    }
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (toastEl) toastEl.style.display = 'none'; }, 4500);
  }

  // ---- The button beside each media bubble ----------------------------------
  var busy = {};    // msgId → true while saving (duplicate taps ignored)
  var tracked = []; // { row, host, id, kind, anchor, wrap, btn, tag, state, folder }

  function makeButton(entry) {
    var wrap = h('div',
      'position:absolute;z-index:5;display:flex;flex-direction:column;align-items:center;gap:6px;width:' + (LOOK.size + 60) + 'px');
    wrap.setAttribute('data-janna-ext', '1');
    var btn = h('button',
      'width:' + LOOK.size + 'px;height:' + LOOK.size + 'px;border-radius:50%;border:0;padding:0;margin:0;' +
      'display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:' + LOOK.shadow + ';' +
      'transition:background-color .15s');
    btn.type = 'button';
    var tag = h('button',
      'display:none;border:0;cursor:pointer;max-width:' + (LOOK.size + 60) + 'px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
      'font:' + LOOK.tagFont + ';color:' + LOOK.tagColor + ';background:' + LOOK.tagBg + ';' +
      'border-radius:10px;padding:4px 8px;box-shadow:0 1px 2px rgba(0,0,0,.15)');
    tag.type = 'button';
    wrap.appendChild(btn);
    wrap.appendChild(tag);
    // WhatsApp must not treat taps on our button as taps on the message.
    ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu'].forEach(function (ev) {
      wrap.addEventListener(ev, function (e) { e.stopPropagation(); });
    });
    btn.addEventListener('mouseenter', function () { if (entry.state === 'go') btn.style.background = LOOK.bgHover; });
    btn.addEventListener('mouseleave', function () { if (entry.state === 'go') btn.style.background = LOOK.bg; });
    btn.addEventListener('click', guard('tap', function (e) { e.preventDefault(); onTap(entry); }));
    tag.addEventListener('click', guard('tag', function (e) {
      e.preventDefault();
      if (entry.state === 'ok') window.open(ORIGIN + '/files/', '_blank'); // «Открыть» → Файлы
      else onTap(entry);
    }));
    entry.wrap = wrap; entry.btn = btn; entry.tag = tag;
    var saved = getSaved(entry.id);
    paint(entry, saved ? 'ok' : 'go', saved ? saved.f : '');
  }

  function paint(entry, state, folderName) {
    entry.state = state;
    entry.folder = folderName || entry.folder || '';
    var btn = entry.btn, tag = entry.tag;
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    tag.style.display = 'none';
    btn.style.cursor = 'pointer';
    if (state === 'go') {
      btn.style.background = LOOK.bg;
      btn.appendChild(svgIcon('save', LOOK.icon, Math.round(LOOK.size * 0.5)));
      btn.title = t('В приложение');
      btn.setAttribute('aria-label', t('В приложение'));
    } else if (state === 'busy') {
      btn.style.background = LOOK.busyBg;
      btn.style.cursor = 'default';
      btn.appendChild(svgIcon('busy', LOOK.busyIcon, Math.round(LOOK.size * 0.55)));
      btn.title = t('Сохраняю…');
      btn.setAttribute('aria-label', t('Сохраняю…'));
      tag.textContent = t('Сохраняю…');
      tag.style.color = LOOK.busyIcon;
      tag.style.display = 'block';
    } else if (state === 'ok') {
      btn.style.background = LOOK.okBg;
      btn.appendChild(svgIcon('ok', '#fff', Math.round(LOOK.size * 0.55)));
      btn.title = t('Сохранено в «{name}»', { name: entry.folder });
      btn.setAttribute('aria-label', btn.title);
      tag.textContent = '«' + entry.folder + '» · ' + t('Открыть');
      tag.title = t('Сохранено в «{name}»', { name: entry.folder });
      tag.style.color = LOOK.tagColor;
      tag.style.display = 'block';
    } else if (state === 'err') {
      btn.style.background = LOOK.errBg;
      btn.appendChild(svgIcon('err', '#fff', Math.round(LOOK.size * 0.55)));
      btn.title = t('Не получилось');
      btn.setAttribute('aria-label', t('В приложение'));
      tag.textContent = t('Не получилось');
      tag.style.color = LOOK.errBg;
      tag.style.display = 'block';
    }
  }

  function place(entry) {
    var host = entry.host;
    var bubble = bubbleOf(entry.anchor.isConnected ? entry.anchor : entry.row, host);
    var hr = rectOf(host), b = rectOf(bubble);
    if (!hr.width || !b.width) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    var w = LOOK.size + 60;
    var incoming = entry.row.querySelector('.message-in') || entry.row.closest('.message-in') ? true
                 : entry.row.querySelector('.message-out') || entry.row.closest('.message-out') ? false
                 : (b.left + b.width / 2) < (hr.left + hr.width / 2);
    // Incoming bubbles sit left → our button goes to their right; outgoing the other way.
    var centerX = incoming ? (b.right - hr.left + LOOK.gap + LOOK.size / 2)
                           : (b.left - hr.left - LOOK.gap - LOOK.size / 2);
    // Never outside the host (would be clipped): clamp.
    centerX = Math.max(w / 2, Math.min(hr.width - w / 2, centerX));
    var left = Math.round(centerX - w / 2);
    var top = Math.round(b.top - hr.top + b.height / 2 - LOOK.size / 2);
    if (entry.wrap.style.left !== left + 'px') entry.wrap.style.left = left + 'px';
    if (entry.wrap.style.top !== top + 'px') entry.wrap.style.top = top + 'px';
    if (DEBUG && bubble.style.outline !== '3px solid rgb(43, 95, 217)') {
      bubble.style.outline = '3px solid rgb(43, 95, 217)';
      entry.debugBubble = bubble;
    }
  }

  var KIND_UI = { photo: 'Фото', video: 'Видео', voice: 'Голосовое сообщение', document: 'Файл' };

  function onTap(entry) {
    if (entry.state === 'busy' || busy[entry.id]) { toast(t('Файл ещё сохраняется, подождите.')); return; }
    if (entry.state === 'ok') { toast(t('Уже сохранено в «{name}»', { name: entry.folder })); return; }
    openPicker(t(KIND_UI[entry.kind]), function (folderId, folderName) {
      save(entry, folderId, folderName);
    });
  }

  function save(entry, folderId, folderName) {
    var id = entry.id;
    if (busy[id]) return;
    busy[id] = true;
    paint(entry, 'busy');
    var row = entry.row;
    var stage = 'grab ' + entry.kind;
    var blobInfo = null;
    Promise.resolve()
      .then(function () { return GRAB[entry.kind](row); })
      .then(function (blob) {
        stage = 'upload ' + entry.kind;
        blobInfo = { type: blob.type, size: blob.size };
        return upload(blob, fileName(entry.kind, row, blob), folderId);
      })
      .then(function () {
        setSaved(id, folderName);
        delete busy[id];
        forEntry(id, function (en) { paint(en, 'ok', folderName); });
        toast(t('Сохранено в «{name}»', { name: folderName }));
        report('saved', { kind: entry.kind, blob: blobInfo });
      })
      .catch(function (e) {
        delete busy[id];
        forEntry(id, function (en) { paint(en, 'err'); });
        toast(/^grab/.test(stage) ? t(ERR_GRAB) : t((e && e.message) || ERR_SAVE));
        reportError(stage, e);
      });
  }
  function forEntry(id, fn) {
    for (var i = 0; i < tracked.length; i++) if (tracked[i].id === id) fn(tracked[i]);
  }

  // ---- Folder picker (minimal copy of web/src/shared/Picker, folder mode) ----
  // Not an iframe of the real one: inside WhatsApp an iframe from her server
  // is third-party, so her SameSite=Lax cookie wouldn't reach it, and
  // WhatsApp's CSP frame-src may block it outright. Same behaviour as the
  // real Picker (tap to select, big labelled button confirms, «Новая папка»),
  // except her last folder is preselected so each file is 2 taps, not 3.
  var pickerEl = null;
  function closePicker() {
    if (pickerEl) { pickerEl.remove(); pickerEl = null; }
    document.removeEventListener('keydown', pickerKeys, true);
  }
  cleanups.push(closePicker);
  function pickerKeys(e) {
    if (!pickerEl) return;
    if (e.key === 'Escape') { e.preventDefault(); closePicker(); }
    // Keep typing inside our dialog: WhatsApp otherwise grabs keys for its composer.
    e.stopPropagation();
  }
  function bigBtn(text, primary) {
    var b = h('button',
      'width:100%;min-height:' + (primary ? 66 : 56) + 'px;border-radius:16px;border:0;cursor:pointer;padding:0 20px;' +
      'font:600 18px ' + LOOK.font + ';' +
      (primary ? 'background:' + LOOK.bg + ';color:#fff;'
               : 'background:' + LOOK.card + ';color:' + LOOK.text + ';box-shadow:inset 0 0 0 2px ' + LOOK.line + ';'),
      text);
    b.type = 'button';
    return b;
  }
  function openPicker(kindLabel, onPick) {
    closePicker();
    var folders = null, selectedId = loadJSON(LAST_KEY, null), creating = false;
    var ov = h('div',
      'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483646;background:rgba(29,36,48,.45);display:flex;align-items:center;justify-content:center;' +
      'font:17px/1.35 ' + LOOK.font + ';color:' + LOOK.text);
    ov.setAttribute('data-janna-ext', '1');
    var panel = h('div',
      'width:520px;max-width:calc(100vw - 32px);max-height:calc(100vh - 48px);background:' + LOOK.pickBg + ';border-radius:16px;' +
      'padding:22px;display:flex;flex-direction:column;box-shadow:0 3px 14px rgba(29,36,48,.18);box-sizing:border-box');
    panel.setAttribute('role', 'dialog');
    ov.appendChild(panel);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) closePicker(); });
    ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'input', 'paste'].forEach(function (ev) {
      panel.addEventListener(ev, function (e) { e.stopPropagation(); });
    });

    var head = h('div', 'display:flex;align-items:flex-start;gap:12px;margin-bottom:14px');
    var titles = h('div', 'flex:1;min-width:0');
    titles.appendChild(h('div', 'margin:0;font:700 24px/1.25 ' + LOOK.font, t('Куда сохранить?')));
    titles.appendChild(h('div', 'color:' + LOOK.muted + ';font-size:15px;margin-top:2px', kindLabel + ' · ' + t('Выберите папку')));
    var close = bigBtn(t('Закрыть'), false);
    close.style.width = 'auto';
    close.addEventListener('click', closePicker);
    head.appendChild(titles); head.appendChild(close);
    panel.appendChild(head);

    var list = h('div',
      'flex:1 1 auto;min-height:0;overflow-y:auto;background:' + LOOK.card + ';border:1px solid ' + LOOK.line + ';border-radius:16px');
    panel.appendChild(list);
    var foot = h('div', 'display:flex;flex-direction:column;gap:14px;margin-top:16px');
    panel.appendChild(foot);

    function renderList() {
      while (list.firstChild) list.removeChild(list.firstChild);
      if (folders === null) { list.appendChild(h('p', 'text-align:center;color:' + LOOK.muted + ';padding:20px;margin:0', t('Загрузка…'))); return; }
      if (!folders.length) { list.appendChild(h('p', 'text-align:center;color:' + LOOK.muted + ';padding:20px;margin:0', t('Папок пока нет.'))); return; }
      folders.forEach(function (f, i) {
        var sel = f.id === selectedId;
        var row = h('button',
          'display:flex;align-items:center;gap:14px;width:100%;min-height:62px;padding:0 18px;border:0;cursor:pointer;text-align:left;' +
          'font:18px ' + LOOK.font + ';color:' + LOOK.text + ';' +
          (i < folders.length - 1 ? 'border-bottom:1px solid #eee6d3;' : '') +
          (sel ? 'background:' + LOOK.accentSoft + ';box-shadow:inset 0 0 0 3px ' + LOOK.bg + ';' : 'background:' + LOOK.card + ';'));
        row.type = 'button';
        row.appendChild(folderIcon());
        row.appendChild(h('span', 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', f.name));
        row.appendChild(h('span', 'color:' + LOOK.muted + ';font-size:15px', f.fileCount ? String(f.fileCount) : ''));
        if (sel) row.appendChild(svgIcon('ok', LOOK.bg, 22));
        row.addEventListener('click', function () { selectedId = f.id; renderList(); renderFoot(); });
        list.appendChild(row);
        if (sel) setTimeout(function () { try { row.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ } }, 0);
      });
    }
    function selected() {
      if (!folders) return null;
      for (var i = 0; i < folders.length; i++) if (folders[i].id === selectedId) return folders[i];
      return null;
    }
    function renderFoot() {
      while (foot.firstChild) foot.removeChild(foot.firstChild);
      if (creating) {
        var input = h('input',
          'width:100%;box-sizing:border-box;min-height:56px;border-radius:14px;border:2px solid ' + LOOK.line + ';padding:0 16px;' +
          'font:18px ' + LOOK.font + ';color:' + LOOK.text + ';background:#fff');
        input.placeholder = t('Название папки');
        var make = bigBtn(t('Создать'), true);
        var cancel = bigBtn(t('Отмена'), false);
        var doCreate = function () {
          var name = input.value.trim();
          if (!name) { input.focus(); return; }
          make.disabled = true;
          api('POST', '/folders', JSON.stringify({ name: name }), 'application/json')
            .then(function (f) {
              creating = false;
              selectedId = f.id;
              return loadFolders();
            })
            .catch(function (e) { make.disabled = false; toast((e && e.message) || t('Не получилось создать папку.')); });
        };
        make.addEventListener('click', doCreate);
        cancel.addEventListener('click', function () { creating = false; renderFoot(); });
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doCreate(); } });
        foot.appendChild(input); foot.appendChild(make); foot.appendChild(cancel);
        setTimeout(function () { input.focus(); }, 0);
        return;
      }
      var add = bigBtn('+ ' + t('Новая папка'), false);
      add.addEventListener('click', function () { creating = true; renderFoot(); });
      foot.appendChild(add);
      var f = selected();
      if (f) {
        var go = bigBtn(t('Сохранить в «{name}»', { name: f.name }), true);
        go.addEventListener('click', function () {
          saveJSON(LAST_KEY, f.id);
          closePicker();
          onPick(f.id, f.name);
        });
        foot.appendChild(go);
      } else {
        foot.appendChild(h('p', 'text-align:center;color:' + LOOK.muted + ';margin:4px 2px 0', t('Выберите папку из списка.')));
      }
    }
    function loadFolders() {
      return api('GET', '/state').then(function (s) {
        folders = (s && s.folders) || [];
        if (!selected()) selectedId = null;
        renderList(); renderFoot();
      }, function (e) {
        folders = [];
        renderList(); renderFoot();
        toast((e && e.message === ERR_NET) ? t(ERR_NET) : t('Не получилось загрузить папки.'));
      });
    }
    pickerEl = ov;
    document.body.appendChild(ov);
    document.addEventListener('keydown', pickerKeys, true);
    renderList(); renderFoot();
    loadFolders();
  }
  function folderIcon() {
    var s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('width', '26'); s.setAttribute('height', '26'); s.setAttribute('viewBox', '0 0 24 24');
    s.style.cssText = 'flex:0 0 auto;display:block';
    var p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z');
    p.setAttribute('fill', LOOK.bg); p.setAttribute('opacity', '.85');
    s.appendChild(p);
    return s;
  }

  // ---- Scanning the chat ----------------------------------------------------
  var stats = { scans: 0, rows: 0, detected: { photo: 0, video: 0, voice: 0, document: 0 } };
  function removeEntry(en) {
    en.wrap.remove();
    en.row.__jannaId = null;
    if (en.debugBubble) en.debugBubble.style.outline = '';
  }
  var scan = guard('scan', function () {
    if (dead) return;
    stats.scans++;
    tracked = tracked.filter(function (en) {
      var alive = en.row.isConnected && en.wrap.isConnected && rowId(en.row) === en.id;
      if (!alive) removeEntry(en);
      return alive;
    });
    var rows = findRows();
    stats.rows = rows.length;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      // (compare first: writing style on WhatsApp's nodes re-triggers our observer)
      if (DEBUG && row.style.outline !== '2px dashed rgb(224, 138, 0)') row.style.outline = '2px dashed rgb(224, 138, 0)';
      var id = rowId(row);
      if (row.__jannaId === id) continue;
      var found;
      try { found = detect(row); } catch (e) { reportError('detect', e); continue; }
      if (!found) continue;
      var entry = { row: row, id: id, kind: found.kind, anchor: found.anchor, host: hostOf(row) };
      makeButton(entry);
      entry.host.appendChild(entry.wrap);
      if (busy[id]) paint(entry, 'busy');
      row.__jannaId = id;
      tracked.push(entry);
      stats.detected[found.kind]++;
    }
    for (var j = 0; j < tracked.length; j++) {
      try { place(tracked[j]); } catch (e) { reportError('place', e); }
    }
    if (DEBUG) debugPanel();
  });
  var scanQueued = false;
  function queueScan() {
    if (scanQueued || dead) return;
    scanQueued = true;
    setTimeout(function () { scanQueued = false; scan(); }, 250);
  }
  var mo = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var tg = records[i].target;
      if (!(tg.closest && tg.closest('[data-janna-ext]'))) { queueScan(); return; }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-id', 'data-icon', 'style'] });
  var placeTimer = setInterval(guard('replace', function () {
    for (var j = 0; j < tracked.length; j++) place(tracked[j]);
  }), 1500);
  window.addEventListener('resize', queueScan);
  cleanups.push(function () {
    mo.disconnect();
    clearInterval(placeTimer);
    window.removeEventListener('resize', queueScan);
    for (var k = 0; k < tracked.length; k++) removeEntry(tracked[k]);
    tracked = [];
    if (dbgEl) dbgEl.remove();
  });

  // ---- Diagnostics: what the page looks like (no message text, ever) ---------
  function scrub(s) {
    // Phone numbers / ids → '#', long hex-ish ids → 'X', capped.
    return String(s).replace(/\d/g, '#').replace(/[A-Za-z0-9]{12,}/g, 'X').slice(0, 120);
  }
  function shape(el, depth) {
    // Tag, role, data-* attribute names, data-icon value, first 2 class names. No text.
    var attrs = [];
    for (var i = 0; i < el.attributes.length; i++) {
      var n = el.attributes[i].name;
      if (/^data-/.test(n) || n === 'role' || n === 'aria-label') attrs.push(n === 'data-icon' ? n + '=' + el.getAttribute(n) : n);
    }
    var cls = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    var src = el.getAttribute('src') || '';
    var s = el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (attrs.length ? '[' + attrs.join(',') + ']' : '') +
            (src ? '{src:' + src.split(':')[0] + '}' : '');
    if (depth <= 0 || !el.children.length) return s;
    var kids = [];
    for (var k = 0; k < el.children.length && k < 6; k++) kids.push(shape(el.children[k], depth - 1));
    return s + ' > (' + kids.join(' | ') + ')';
  }
  // How many title="name.ext" the chat has (counts only; names are never sent).
  function countFileTitles() {
    var n = 0, els = chatPane().querySelectorAll('[title]');
    for (var i = 0; i < els.length; i++) if (WA.fileTitleRe.test((els[i].getAttribute('title') || '').trim())) n++;
    return n;
  }
  function countSel(sel) { try { return document.querySelectorAll(sel).length; } catch (e) { return 'err'; } }
  function pageSummary() {
    var pane = chatPane();
    var icons = {}, iconEls = pane.querySelectorAll('[data-icon]');
    for (var i = 0; i < iconEls.length && i < 3000; i++) icons[iconEls[i].getAttribute('data-icon')] = 1;
    var ids = document.querySelectorAll('[data-id]'), idSamples = [];
    for (var j = 0; j < ids.length && idSamples.length < 4; j++) idSamples.push(scrub(ids[j].getAttribute('data-id')));
    var imgs = document.querySelectorAll('img'), imgSchemes = {};
    for (var k = 0; k < imgs.length; k++) {
      var sch = (imgs[k].getAttribute('src') || 'none').split(':')[0];
      imgSchemes[sch] = (imgSchemes[sch] || 0) + 1;
    }
    var rows = findRows(), rowShapes = [];
    for (var r = Math.max(0, rows.length - 3); r < rows.length; r++) rowShapes.push(shape(rows[r], 4).slice(0, 1500));
    var waVersion = '';
    try {
      for (var q = 0; q < localStorage.length; q++) {
        var key = localStorage.key(q);
        if (/version/i.test(key)) waVersion += key + '=' + String(localStorage.getItem(key)).slice(0, 40) + '; ';
      }
    } catch (e) { /* ignore */ }
    return {
      chrome: (/Chrome\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || '?',
      waVersion: waVersion.slice(0, 300),
      hasMain: !!document.getElementById('main'),
      paneTag: pane === document.body ? 'body' : (pane.id ? '#' + pane.id : pane.getAttribute('role')),
      rowStrategy: rowStrategy,
      counts: {
        dataId: ids.length, rows: rows.length,
        messageIn: countSel('.message-in'), messageOut: countSel('.message-out'),
        roleRow: countSel('[role="row"]'), roleApplication: countSel('[role="application"]'),
        img: imgs.length, bgImage: countSel('[style*="background-image"]'),
        video: countSel('video'), audio: countSel('audio'), slider: countSel('[role="slider"]'),
        prePlain: countSel(WA.prePlain),
        fileTitles: countFileTitles(),
      },
      imgSchemes: imgSchemes,
      detected: stats.detected,
      tracked: tracked.length,
      buttonsOnPage: countSel('[data-janna-ext] button'),
      dataIcons: Object.keys(icons).slice(0, 120),
      dataIdSamples: idSamples,
      rowShapes: rowShapes,
      errors: errorLog.slice(-10),
      scans: stats.scans,
    };
  }
  // One summary per load, once WhatsApp has had time to render a chat.
  // Repeated once more later if nothing was found the first time.
  var sumTimer1 = setTimeout(guard('summary', function () {
    report('summary', pageSummary());
  }), 20000);
  var sumTimer2 = setTimeout(guard('summary2', function () {
    if (!tracked.length) report('summary-still-nothing', pageSummary());
  }), 120000);
  cleanups.push(function () { clearTimeout(sumTimer1); clearTimeout(sumTimer2); });

  // ---- Dev-only visual debug (localStorage 'janna-ext-debug' = '1') ----------
  var dbgEl = null;
  function debugPanel() {
    if (!dbgEl) {
      dbgEl = h('pre',
        'position:fixed;top:8px;right:8px;z-index:2147483647;margin:0;padding:8px 10px;max-width:360px;max-height:50vh;overflow:auto;' +
        'background:rgba(16,20,24,.9);color:#D1E7DD;font:11px/1.35 Consolas,monospace;border-radius:8px;white-space:pre-wrap');
      dbgEl.setAttribute('data-janna-ext', '1');
      document.body.appendChild(dbgEl);
    }
    dbgEl.textContent = 'janna-ext v' + VERSION + ' (debug)\nrows: ' + stats.rows + ' via ' + rowStrategy +
      '\nbuttons: ' + tracked.length + '  photo/video/voice/doc: ' + stats.detected.photo + '/' + stats.detected.video + '/' +
      stats.detected.voice + '/' + stats.detected.document +
      '\nscans: ' + stats.scans + '\nerrors:\n' + errorLog.slice(-5).join('\n');
  }

  scan();
  } // main
})();
