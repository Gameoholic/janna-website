# Chrome extension (step 1: dummy)

For her Windows 7 PC, Chrome ~109. Plan: `docs/EXTENSION.md`.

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
