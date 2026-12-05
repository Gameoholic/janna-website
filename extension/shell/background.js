/* global JANNA_SERVER, JANNA_SHELL_VERSION */
// Thin shell (Manifest V2, Chrome 109). Fetches the real logic from her
// server and injects it into WhatsApp Web tabs with tabs.executeScript.
// - Runs in the extension's isolated world, so WhatsApp's page CSP does not
//   apply; executeScript({code}) is allowed in MV2 (it was removed in MV3).
// - The fetch is from the background page with host permission for her
//   server: no CORS, and the "jd" device cookie (SameSite=Lax) is sent,
//   because Chrome treats it as a same-site request.
// - Re-checks every few minutes; if the code changed, re-injects into open
//   WhatsApp tabs, so a deploy shows up without reloading anything.
// - Last good code is kept in storage, so a server hiccup changes nothing.

var LOGIC_URL = JANNA_SERVER + '/ext/main.js?shell=' + encodeURIComponent(JANNA_SHELL_VERSION);
var POLL_MINUTES = 5;
var WHATSAPP = 'https://web.whatsapp.com/*';
var current = null; // last code we injected

function getCode() {
  return fetch(LOGIC_URL, { credentials: 'include', cache: 'no-store' })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    })
    .then(function (code) {
      chrome.storage.local.set({ code: code });
      return code;
    })
    .catch(function () {
      return new Promise(function (resolve) {
        chrome.storage.local.get('code', function (d) { resolve((d && d.code) || null); });
      });
    });
}

function inject(tabId, code) {
  if (!code) return;
  chrome.tabs.executeScript(tabId, { code: code, runAt: 'document_idle' }, function () {
    void chrome.runtime.lastError; // tab closed / navigated away — ignore
  });
}

function injectAll(code) {
  chrome.tabs.query({ url: WHATSAPP }, function (tabs) {
    for (var i = 0; i < tabs.length; i++) inject(tabs[i].id, code);
  });
}

// A WhatsApp page loaded: give it the freshest logic.
chrome.runtime.onMessage.addListener(function (msg, sender) {
  if (!msg || msg.type !== 'janna-load' || !sender.tab) return;
  getCode().then(function (code) {
    current = code;
    inject(sender.tab.id, code);
  });
});

// Periodic check: a deploy reaches an already-open WhatsApp tab.
function poll() {
  getCode().then(function (code) {
    if (code && code !== current) {
      current = code;
      injectAll(code);
    }
  });
}
chrome.alarms.create('janna-poll', { periodInMinutes: POLL_MINUTES });
chrome.alarms.onAlarm.addListener(function (a) { if (a.name === 'janna-poll') poll(); });

// Fresh install / reload / Chrome start: content scripts don't run in tabs
// that were already open, so inject there directly.
poll();
