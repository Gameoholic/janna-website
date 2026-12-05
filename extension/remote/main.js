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
// FRAGILITY: everything below that touches WhatsApp's DOM is reverse-
// engineered from the live page and WILL break when WhatsApp changes its
// markup. All WhatsApp selectors live in the WA block below so a fix is one
// place. Our own UI is styled with element.style only (no <style> tags) so
// WhatsApp's page CSP can't block it.
(function () {
  var VERSION = 3;
  // Replaced by the server (routes/ext.ts):
  var DEVICE_OK = __JANNA_DEVICE__;        // her device cookie came with the fetch
  var TOKEN = '__JANNA_EXT_TOKEN__';       // per-device API token, rotates daily (extAuth.ts)
  var ORIGIN = '__JANNA_ORIGIN__';         // her server, e.g. https://app.jannawebsite.online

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
  // WA — every WhatsApp selector. Fragile by nature; fix here first.
  // ===================================================================
  var WA = {
    // One element per message. Its data-id looks like
    // "false_<chat>@c.us_<msgid>" — stable for years, the sturdiest hook.
    message: '[data-id]',
    messageIdRe: /^(true|false)_/,
    // Voice / audio messages: their play button icon.
    voice: '[data-icon="audio-play"],[data-icon="ptt-play"],[data-icon^="ptt-"],[data-icon*="audio-play"],' +
           'button[aria-label*="голосов" i],button[aria-label*="voice" i]',
    voicePlay: '[data-icon="audio-play"],[data-icon="ptt-play"],[data-icon*="audio-play"],' +
               'button[aria-label*="Воспроизв" i],button[aria-label*="Play" i]',
    // Videos (and GIFs, which WhatsApp stores as mp4): the play/video icon on the thumbnail.
    video: '[data-icon="media-play"],[data-icon="video-pip"],[data-icon*="msg-video"],[data-icon="media-gif"],[data-icon*="video-play"]',
    // Not yet downloaded by WhatsApp: its own download arrow.
    notDownloaded: '[data-icon="media-download"],[data-icon="audio-download"],[data-icon*="-download"]',
    // Documents (PDF etc.) are not photos even if they carry a preview image.
    document: '[data-icon^="doc-"],[data-icon*="document"]',
    // The media viewer's close button.
    viewerClose: '[data-icon="x-viewer"],[data-icon="x"],[aria-label="Закрыть"],[aria-label="Close"]',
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
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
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

  // ---- Remembered state (WhatsApp's localStorage, our own keys) ----------
  function loadJSON(key, dflt) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? dflt : v; } catch (e) { return dflt; }
  }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  var SAVED_KEY = 'janna-ext-saved';      // { msgId: { f: folderName, at: ts } }
  var LAST_KEY = 'janna-ext-last-folder'; // folder id she picked last
  function getSaved(id) { return loadJSON(SAVED_KEY, {})[id] || null; }
  function setSaved(id, folderName) {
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
      .catch(function () { throw new Error(ERR_NET); })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.message) || ERR_SAVE);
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
    // "[14:11, 05.12.2026] Лена: " (WhatsApp's own copy-text prefix; date order
    // follows her locale — Russian Chrome gives DD.MM.YYYY).
    var pp = msgEl.querySelector(WA.prePlain);
    var raw = pp ? pp.getAttribute('data-pre-plain-text') || '' : '';
    var m = /\[(\d{1,2}):(\d{2}),\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\]\s*([^:]*):?/.exec(raw);
    if (m) {
      return { date: new Date(+m[5], +m[4] - 1, +m[3], +m[1], +m[2]), who: (m[6] || '').trim() };
    }
    return { date: new Date(), who: '' };
  }
  var EXT = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
    'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'video/3gpp': '.3gp',
    'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.m4a',
    'audio/amr': '.amr', 'audio/wav': '.wav', 'audio/webm': '.webm',
  };
  var DEFAULT_EXT = { photo: '.jpg', video: '.mp4', voice: '.ogg' };
  // Always Russian (these are her files, not UI): «Голосовое сообщение — Лена — 5 декабря 2026, 14.32.ogg»
  var KIND_FILE = { photo: 'Фото', video: 'Видео', voice: 'Голосовое сообщение' };
  function fileName(kind, msgEl, blob) {
    var info = messageInfo(msgEl);
    var d = info.date;
    var when = d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + d.getHours() + '.' + pad(d.getMinutes());
    var type = (blob.type || '').split(';')[0].trim().toLowerCase();
    var ext = EXT[type] || DEFAULT_EXT[kind];
    var who = info.who.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, 40);
    return KIND_FILE[kind] + (who ? ' — ' + who : '') + ' — ' + when + ext;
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
  function inMessage(el) { return !!el.closest(WA.message); }
  function biggestImg(root, filter) {
    var best = null, bestArea = 0;
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (filter && !filter(img)) continue;
      var r = img.getBoundingClientRect();
      var area = r.width * r.height;
      if (area > bestArea) { best = img; bestArea = area; }
    }
    return best;
  }
  function isMediaImg(img) {
    var src = img.getAttribute('src') || '';
    if (!/^(blob:|data:image)/.test(src)) return false;
    if (img.closest('a[href^="http"]')) return false; // link previews
    var r = img.getBoundingClientRect();
    return r.width >= 100 && r.height >= 60;         // skips emoji, avatars, quoted-reply thumbs
  }
  // If WhatsApp hasn't downloaded it yet, press its own download arrow and wait.
  function ensureDownloaded(msgEl) {
    var dl = msgEl.querySelector(WA.notDownloaded);
    if (!dl) return Promise.resolve();
    clickEl(dl);
    return waitFor(function () { return !msgEl.querySelector(WA.notDownloaded); }, 120000);
  }
  // Media viewer: opened by clicking the bubble; we take the full file and close it.
  function snapshotOutside(sel) {
    var seen = {};
    var els = document.querySelectorAll(sel);
    for (var i = 0; i < els.length; i++) if (!inMessage(els[i])) seen[els[i].getAttribute('src')] = 1;
    return seen;
  }
  function closeViewer() {
    var btn = null;
    var cands = document.querySelectorAll(WA.viewerClose);
    for (var i = 0; i < cands.length; i++) if (!inMessage(cands[i])) { btn = cands[i]; break; }
    if (btn) clickEl(btn);
    else {
      var ev = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', ev));
    }
  }
  function viaViewer(msgEl, clickTarget, sel) {
    var before = snapshotOutside(sel);
    clickEl(clickTarget);
    return waitFor(function () {
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) {
        var src = els[i].getAttribute('src');
        if (!inMessage(els[i]) && src && !before[src]) return els[i];
      }
      return null;
    }, 30000).then(function (el) {
      if (!el) { closeViewer(); throw new Error('no viewer media'); }
      if (el.tagName === 'VIDEO') { try { el.pause(); } catch (e) { /* ignore */ } }
      var src = el.getAttribute('src');
      return fetchBlob(src).then(function (b) { closeViewer(); return b; },
                                 function (e) { closeViewer(); throw e; });
    });
  }
  function grabPhoto(msgEl) {
    return ensureDownloaded(msgEl).then(function () {
      var img = biggestImg(msgEl, isMediaImg);
      if (!img) throw new Error('no img');
      var src = img.getAttribute('src');
      // The bubble's blob can be a reduced preview, so the viewer (full size)
      // goes first; the bubble's own blob is the fallback.
      return viaViewer(msgEl, img, 'img[src^="blob:"]').catch(function (e) {
        if (/^blob:/.test(src)) return fetchBlob(src);
        throw e;
      });
    });
  }
  function grabVideo(msgEl) {
    return ensureDownloaded(msgEl).then(function () {
      var inline = msgEl.querySelector('video[src^="blob:"]'); // GIFs play inline
      if (inline) return fetchBlob(inline.getAttribute('src'));
      var target = msgEl.querySelector(WA.video) || biggestImg(msgEl, isMediaImg);
      if (!target) throw new Error('no video target');
      return viaViewer(msgEl, target, 'video[src^="blob:"]');
    });
  }
  function grabVoice(msgEl) {
    return ensureDownloaded(msgEl).then(function () {
      var a = msgEl.querySelector('audio[src^="blob:"]');
      if (a) return fetchBlob(a.getAttribute('src'));
      // WhatsApp makes the <audio> only when it plays: start it, take the
      // file, stop it again at once.
      var known = {};
      var all = document.querySelectorAll('audio');
      for (var i = 0; i < all.length; i++) known[all[i].getAttribute('src') || ''] = 1;
      var play = msgEl.querySelector(WA.voicePlay);
      if (!play) throw new Error('no play button');
      clickEl(play);
      return waitFor(function () {
        var list = document.querySelectorAll('audio');
        for (var j = 0; j < list.length; j++) {
          var s = list[j].getAttribute('src') || '';
          if (/^blob:/.test(s) && (!known[s] || !list[j].paused)) return list[j];
        }
        return null;
      }, 15000).then(function (audio) {
        if (!audio) throw new Error('no audio');
        try { audio.pause(); audio.currentTime = 0; } catch (e) { /* ignore */ }
        return fetchBlob(audio.getAttribute('src'));
      });
    });
  }
  var GRAB = { photo: grabPhoto, video: grabVideo, voice: grabVoice };

  // ---- Which messages are media ---------------------------------------------
  function kindOf(msgEl) {
    if (msgEl.querySelector(WA.document)) return null;
    if (msgEl.querySelector(WA.voice)) return 'voice';
    if (msgEl.querySelector(WA.video)) return 'video';
    if (biggestImg(msgEl, isMediaImg)) return 'photo';
    return null;
  }
  // The bubble: the widest ancestor of the media that's still clearly
  // narrower than the full-width message row.
  function bubbleOf(msgEl) {
    var media = msgEl.querySelector(WA.voice) || msgEl.querySelector(WA.video) || biggestImg(msgEl, isMediaImg);
    if (!media) return null;
    var rowW = msgEl.getBoundingClientRect().width;
    var el = media;
    while (el.parentElement && el.parentElement !== msgEl &&
           el.parentElement.getBoundingClientRect().width < rowW - 40) {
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
      document.body.appendChild(toastEl);
      cleanups.push(function () { if (toastEl) toastEl.remove(); toastEl = null; });
    }
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (toastEl) toastEl.style.display = 'none'; }, 4500);
  }

  // ---- The button beside each media bubble ----------------------------------
  // state per message id: 'busy' while saving (duplicate taps ignored).
  var busy = {};
  var tracked = []; // { msgEl, id, kind, wrap }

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
    btn.addEventListener('click', function (e) { e.preventDefault(); onTap(entry); });
    tag.addEventListener('click', function (e) {
      e.preventDefault();
      if (entry.state === 'ok') window.open(ORIGIN + '/files/', '_blank'); // «Открыть» → Файлы
      else onTap(entry);
    });
    entry.wrap = wrap; entry.btn = btn; entry.tag = tag;
    var saved = getSaved(entry.id);
    paint(entry, saved ? 'ok' : 'go', saved ? saved.f : '');
    return wrap;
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
    var msgEl = entry.msgEl;
    var bubble = bubbleOf(msgEl);
    if (!bubble) return;
    var row = msgEl.getBoundingClientRect();
    var b = bubble.getBoundingClientRect();
    if (!row.width || !b.width) return;
    if (getComputedStyle(msgEl).position === 'static') msgEl.style.position = 'relative';
    var w = LOOK.size + 60;
    var incoming = (b.left + b.width / 2) < (row.left + row.width / 2);
    // Incoming bubbles sit left → our button goes to their right; outgoing the other way.
    var centerX = incoming ? (b.right - row.left + LOOK.gap + LOOK.size / 2)
                           : (b.left - row.left - LOOK.gap - LOOK.size / 2);
    var left = Math.round(centerX - w / 2);
    var top = Math.round(b.top - row.top + b.height / 2 - LOOK.size / 2);
    if (entry.wrap.style.left !== left + 'px') entry.wrap.style.left = left + 'px';
    if (entry.wrap.style.top !== top + 'px') entry.wrap.style.top = top + 'px';
  }

  var KIND_UI = { photo: 'Фото', video: 'Видео', voice: 'Голосовое сообщение' };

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
    var msgEl = entry.msgEl;
    var stage = 'grab';
    GRAB[entry.kind](msgEl)
      .then(function (blob) {
        stage = 'upload';
        return upload(blob, fileName(entry.kind, msgEl, blob), folderId);
      })
      .then(function () {
        setSaved(id, folderName);
        delete busy[id];
        // The row may have been re-rendered meanwhile: paint whichever entry has this id now.
        forEntry(id, function (en) { paint(en, 'ok', folderName); });
        toast(t('Сохранено в «{name}»', { name: folderName }));
      })
      .catch(function (e) {
        delete busy[id];
        forEntry(id, function (en) { paint(en, 'err'); });
        toast(stage === 'grab' ? t(ERR_GRAB) : t((e && e.message) || ERR_SAVE));
        try { console.warn('[janna-ext] save failed at ' + stage, e); } catch (x) { /* ignore */ }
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
      'position:fixed;inset:0;z-index:2147483646;background:rgba(29,36,48,.45);display:flex;align-items:center;justify-content:center;' +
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
  function scan() {
    if (dead) return;
    // Forget entries whose message left the page or was recycled for another message.
    tracked = tracked.filter(function (en) {
      var alive = en.msgEl.isConnected && en.msgEl.getAttribute('data-id') === en.id && en.wrap.isConnected;
      if (!alive) { en.wrap.remove(); en.msgEl.__jannaId = null; }
      return alive;
    });
    var msgs = document.querySelectorAll(WA.message);
    for (var i = 0; i < msgs.length; i++) {
      var msgEl = msgs[i];
      var id = msgEl.getAttribute('data-id') || '';
      if (!WA.messageIdRe.test(id)) continue;
      if (msgEl.parentElement && msgEl.parentElement.closest(WA.message)) continue; // nested (quoted) data-id
      if (msgEl.__jannaId === id) continue;
      var kind = kindOf(msgEl);
      if (!kind) continue;
      var entry = { msgEl: msgEl, id: id, kind: kind };
      msgEl.appendChild(makeButton(entry));
      if (busy[id]) paint(entry, 'busy');
      msgEl.__jannaId = id;
      tracked.push(entry);
    }
    for (var j = 0; j < tracked.length; j++) place(tracked[j]);
  }
  var scanQueued = false;
  function queueScan() {
    if (scanQueued || dead) return;
    scanQueued = true;
    setTimeout(function () { scanQueued = false; scan(); }, 250);
  }
  var mo = new MutationObserver(function (records) {
    // Ignore changes that are only our own elements.
    for (var i = 0; i < records.length; i++) {
      var tg = records[i].target;
      if (!(tg.closest && tg.closest('[data-janna-ext]'))) { queueScan(); return; }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-id', 'data-icon'] });
  // Images finishing loading / window resizes change bubble sizes without DOM mutations.
  var placeTimer = setInterval(function () { for (var j = 0; j < tracked.length; j++) place(tracked[j]); }, 1500);
  window.addEventListener('resize', queueScan);
  cleanups.push(function () {
    mo.disconnect();
    clearInterval(placeTimer);
    window.removeEventListener('resize', queueScan);
    for (var k = 0; k < tracked.length; k++) { tracked[k].wrap.remove(); tracked[k].msgEl.__jannaId = null; }
    tracked = [];
  });
  scan();
})();
