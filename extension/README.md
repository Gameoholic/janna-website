# Chrome extension

For her Windows 7 PC, Chrome ~109. Plan: `docs/EXTENSION.md`.

## Step 2: «В приложение» on WhatsApp media

All in `remote/main.js`, **no shell change**. Styling is the `LOOK` block; every
WhatsApp selector is in the `WA` block.

- **Upload auth:** the code runs inside web.whatsapp.com, so its requests to her
  server are cross-origin and her SameSite=Lax cookie isn't sent. Instead the
  server bakes a per-device token into `/ext/main.js` (only when the cookie came
  with the shell's fetch), valid today and yesterday (`server/src/extAuth.ts`).
  It's sent as `X-Janna-Ext`. CORS is open for `https://web.whatsapp.com` on a
  small allowlist only (folder list, new folder, upload, chunked upload). The
  token rotates daily, so the shell re-injects once a day.
- **Picker:** a minimal copy of `web/src/shared/Picker`, not an iframe (her
  cookie wouldn't reach a third-party iframe, and WhatsApp's CSP may block it).
  Her last folder is preselected, so each file is 2 taps.
- **Bytes:** read from what WhatsApp already decrypted in the page (`blob:`
  URLs; the isolated world shares the page origin). Photo: opens the viewer for
  a moment to get the full-size image (fallback: the bubble's blob). Video: opens
  the viewer and takes the `<video>` blob. Voice: starts playback, takes the
  `<audio>` blob, stops it. If WhatsApp hasn't downloaded the media yet, it
  presses WhatsApp's own download arrow first.
- **Fragility:** the `WA` selectors (data-id, data-icon names, aria-labels) are
  reverse-engineered and untested on the live page. Most likely to fail: voice
  (if WhatsApp plays audio without an `<audio>` in the DOM) and video (if the
  viewer streams through MediaSource, whose blob can't be fetched). A failure
  shows a red «!» and a Russian message; nothing is half-saved. Debug: DevTools
  console on WhatsApp, look for `[janna-ext]`.
- **Robust fallback:** what the maintained WhatSave extension does: WhatsApp's
  own internals in the page world (wa-js, `msg.downloadMedia()`). That needs a
  shell change (a page-world script), so one manual reinstall.
- **Documents** (files sent as attachments: mp3, mpeg, pdf, anything): detected
  by a document `data-icon` or a `title="name.ext"` plus WhatsApp's download
  arrow / size text. Bytes: we press WhatsApp's own download, catch its
  `<a download href="blob:…">` click on window (capture), cancel the browser
  download and take the blob, with WhatsApp's original file name. Fragile: if
  WhatsApp clicks a detached anchor, we can't see it, the file goes to her
  Downloads as before, and an `error` report says "not intercepted".
- Saved state is remembered per message (WhatsApp's localStorage), so a second
  tap says «Уже сохранено в …» instead of saving twice.

### When it doesn't work on her PC: read its self-reports

`main.js` reports to `POST /ext/diag` (public, size-capped, rate-limited,
write-only; stored in `data/logs/ext-diag.jsonl`). Read them in **/dev → WhatsApp
extension reports**:
- `boot`: it was injected (Chrome version, whether the token is there).
- `summary` (~20s after load) and `summary-still-nothing` (2 min, only if no
  button yet): row strategy used, counts per selector, all `data-icon` names in
  the chat, scrubbed `data-id` samples, tag/attribute shapes of the last rows,
  recent errors. No message text.
- `error`: stage + message + stack (grab, upload, scan, place…).
- `saved`: kind + blob type/size on success.

**No `boot` at all** after a deploy means the fetch from the WhatsApp page to
her server is blocked (e.g. WhatsApp's CSP `connect-src` applying to the
isolated world). Then uploads can't work either and we need a shell change
(route requests through the background page).

Dev-only visual debug on her PC: in DevTools on web.whatsapp.com run
`localStorage.setItem('janna-ext-debug','1')` and reload: message rows get an
orange dashed outline, detected bubbles a blue one, and a live counter appears
top-right.

## Step 1: the dummy

## How it updates itself

- `shell/` is the unpacked extension installed once on her PC. It's a thin
  Manifest V2 shell (Chrome 109 still runs MV2) and does no work itself.
- `remote/main.js` is the real logic. Her server serves it at `/ext/main.js`
  (`server/src/routes/ext.ts`). The shell's background page fetches it, then
  injects it into WhatsApp Web tabs with `chrome.tabs.executeScript({code})`.
- When it fetches: on every WhatsApp page load, and every 5 minutes. If the
  code changed, it's injected again into open WhatsApp tabs. **So you deploy
  and within 5 minutes it shows on her PC, with no reload and no reinstall.**
- If the server can't be reached, it uses the last good copy (kept in
  `chrome.storage`).

Why this works on Chrome 109 + WhatsApp:
- WhatsApp's CSP doesn't apply. Injected code runs in the extension's isolated
  world, not the page, and MV2 puts no CSP on that world. Code strings for
  `executeScript` are allowed in MV2 (MV3 removed them).
- The fetch goes from the background page, not from WhatsApp, so WhatsApp's
  `connect-src` doesn't apply either. Host permission for her server means no
  CORS.

**Auth:** the background fetch sends the `jd` device cookie (SameSite=Lax).
Chrome treats an extension request to a host it has permission for as
same-site. That only works if her Chrome profile has the cookie, meaning
Файлы was set up in that Chrome. The badge shows which case you're in:
green «приложение подключено» or orange «приложение не подключено». Treat this
as unproven until you see it green on her PC.

**When the shell has to change** (`manifest.json`, `config.js`, new
permissions such as YouTube in step 3), a deploy doesn't reach it. You have to
replace the folder and press reload once. Keep these changes rare. If they
become common, that's when to build the updater fallback.

**Risk to know:** whatever her server serves at `/ext/main.js` runs with the
extension's permissions in her browser. Anyone who controls her server
controls that.

## Install on her PC (once)

1. On her PC, in Chrome, open `https://app.jannawebsite.online/ext/shell.zip`.
   Unzip it somewhere permanent where she won't tidy it away, e.g.
   `C:\janna-extension`. If the folder is moved or deleted, the extension
   disappears.
2. Open `chrome://extensions`. Turn on **Режим разработчика** (Developer mode,
   top right).
3. Click **Загрузить распакованное расширение** (Load unpacked) and choose the
   `janna-extension` folder (the one with `manifest.json` in it).
4. Open `https://web.whatsapp.com`. A badge should appear bottom-left:
   «Тест расширения · версия 1 · …».

To test an update: change `VERSION` in `remote/main.js`, commit, push, then
"Pull & redeploy" in the dev panel. Within 5 minutes the badge on her PC shows
the new number, or right away if WhatsApp is reloaded.

Developer-only English: on web.whatsapp.com, in DevTools, run
`localStorage.setItem('janna-ext-lang','en')`, then wait for the next inject.
She always sees Russian.

## The developer-mode warning

On Windows, Chrome shows a bubble on every start (and sometimes after it)
while an unpacked extension is loaded. In Russian it reads roughly «Отключите
расширения, работающие в режиме разработчика», with an **Отключить** button.

- **It comes back every Chrome start.** There's no setting to turn it off.
- **The real danger: if she clicks «Отключить», the extension is off** until
  someone re-enables it in `chrome://extensions`. Tell her to close it with ✕,
  or just ignore it.
- The ways to suppress it aren't good options here. Enterprise policy only
  works on Pro/Enterprise Windows, and off-store force-install needs a managed
  (domain-joined) machine. Patching `chrome.dll` is fragile and unofficial.
  Verify step 1 on her real PC: if the bubble turns out to be a real problem,
  decide then.
