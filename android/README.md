# Android app («Мой Диск»)

A sideloaded APK (no Play Store) that opens the **live website**
(`https://app.jannawebsite.online/`) in a WebView and adds what a browser can't
do reliably:

- **Offline videos as real files.** Every video she plays is downloaded in full
  into the app's private storage (`files/videos/`) by WorkManager: in the
  background, after the app is closed, resuming after a signal drop, continuing
  after a reboot. Once complete, the player loads it from the phone's own
  loopback server (`LocalMediaServer`, http://127.0.0.1 with real Range/206;
  the page asks `JannaAndroid.localUrl(id)`), with or without signal. Not
  `shouldInterceptRequest`: WebView re-applies the Range to an intercepted
  stream, so every seek got the wrong bytes and saved videos stuttered. Not yet
  complete → the player goes straight to the network, untouched, while the
  download runs alongside. Rules (set in /dev): on/off, `keepDays` (not played
  for that long → removed), `maxFileMB` (default 1024 = 1 GB; bigger files
  are never saved). No total budget: it keeps saving while the phone has room,
  always leaving max(1 GB, 10% of storage) free, dropping least recently
  played first. What the phone holds is reported to /dev. (The website's own
  piece-by-piece video cache was removed: serving video through it made
  playback stutter.)
- **Reminders as real phone alarms.** Web Push does **not** work inside an
  Android WebView (no `PushManager`/`Notification` there), so the PWA's
  push path can't reach the app. Instead of a silent downgrade (or adding FCM,
  which needs a Firebase project and Google Play services), the app fetches
  `/api/app/schedule` and sets `AlarmManager.setAlarmClock` alarms. At the due
  time: a full-screen, looping, alarm-volume notification that turns the screen
  on over the lock screen and opens the app, where the website's own takeover
  shows (it works offline too — the app hands the alarm to the page). «OK» /
  «Через 5 минут» work from the notification as well; with no signal they're
  queued and sent when it's back. While ringing, the app asks the server every
  10 s whether it was answered on another device and stops if so. Heads-up
  ("Скоро: …") notifications use the same lead times as the server's pushes.
  The schedule is refreshed on app open, whenever reminders change (SSE), every
  15 minutes in the background, and after a reboot.
  *Limit:* a reminder created on another device while her phone has had no
  signal since can't be known to the phone — it rings once the phone next
  syncs (and the server keeps it «ringing» until someone presses OK).
- **No login (P7).** The device cookie lives in the app's own WebView. The
  one-time setup link (`/setup/<code>`) opens straight in the app (Android App
  Links, verified by the server's `/.well-known/assetlinks.json`).

Website changes need **no new APK** — the app always loads the live site. A new
APK is only needed when something in `android/` changes.

## Install on her phone (once)

1. Send her the link `https://app.jannawebsite.online/app.apk` on WhatsApp
   (the server serves the committed `android/release/MoyDisk.apk`).
2. She taps it → the APK downloads → she taps the download → Android asks to
   allow installing from Chrome («Разрешить из этого источника») → «Установить». (Play Protect may warn
   about an unknown developer: «Всё равно установить».)
3. Open «Мой Диск». It shows «Это устройство ещё не подключено».
4. In /dev create a setup link and send it to her on WhatsApp. She taps it →
   it opens **in the app** and she's in. If Android instead offers a choice of
   apps, pick «Мой Диск» (never Chrome — Chrome would get the cookie, not the
   app).
5. On Android 13+ the app asks once to allow notifications — «Разрешить».
   (Her A31 on Android 10–12 doesn't ask.)
6. Recommended on Samsung: Settings → Apps → Мой Диск → Battery →
   «Не ограничено», so downloads and the 15-minute sync aren't put to sleep.
   (Alarms ring regardless.)

The old Chrome PWA icons can stay or be removed; they don't interfere. If both
the PWA and the app are on the phone, the PWA may also show push notifications
for the same reminder.

## Build a new APK (this Windows machine)

```powershell
cd android
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
.\gradlew.bat :app:dist
```

Output: `android/release/MoyDisk.apk` (signed release; also at
`app/build/outputs/apk/release/app-release.apk`). It is committed: commit,
push, «Pull & redeploy», and `/app.apk` serves the new one. The versionCode is
the build time, so every new APK installs over the old one. Her data, cookie
and stored videos are kept.

`dist` also writes `release/version.json` (commit it with the APK), served at
`/app.version`. Inside the app, «Мой Диск» (the home page) always has an
«Обновить приложение» button at the very bottom, away from the tiles. A tap
first checks `/app.version` against the installed versionCode: same →
«Приложение обновлено.» in place, nothing downloaded; newer → it downloads
`/app.apk` inside the app and opens Android's installer → «Обновить». The first time, Android makes her allow
the app to install apps («Разрешить из этого источника»); the app opens
that switch and continues once she's back. The very first app version has
no installer code, so for it the button just opens `/app.apk` (download,
then tap the notification). /dev → Devices shows the server's version, and
Offline videos shows each phone's installed version.

Needs: JDK 17 (or 21), the Android SDK at
`%LOCALAPPDATA%\Android\Sdk` (named in `android/local.properties`, not
committed — create it with `sdk.dir=C\:/Users/<you>/AppData/Local/Android/Sdk`).
To point a build at a test server: `.\gradlew.bat :app:dist -PjannaOrigin=https://staging.example.com`.

## Signing key — keep it safe

- Keystore: `C:\Users\Daniel\.janna-android\janna-release.jks`
- Passwords/alias: `C:\Users\Daniel\.janna-android\keystore.properties`
  (read automatically by the build; an `android/keystore.properties` overrides it)
- Neither is committed. **Back both up.** Without this key, a new APK can't
  update the installed app (she would have to uninstall, losing her stored
  videos and the device cookie, and be set up again), and the server's
  `assetlinks.json` would need the new fingerprint.
- Certificate SHA-256 (public; in `server/src/routes/app.ts`, overridable with
  the `ANDROID_CERT_SHA256` env var):
  `15:C2:44:2C:14:08:27:96:5D:5A:68:1F:E9:4C:A8:9A:2F:0D:61:A7:FD:F4:29:EB:17:F3:80:D0:50:98:40:08`

## Server/web pieces it depends on

The app needs these deployed on the server (they're harmless for the website):

- `server/src/routes/app.ts` — `GET /api/app/schedule` and
  `/.well-known/assetlinks.json`.
- `web/src/shared/nativeApp.ts` — the page↔app bridge (`window.JannaAndroid`);
  `mediaCache.ts` hands played videos to the app instead of the SW cache,
  `alarm.tsx` keeps the takeover and the phone's alarms in step,
  `VideoPlayer.tsx` keeps the screen on while a video plays.

## Layout

```
app/src/main/java/online/jannawebsite/app/
  MainActivity.kt        WebView, bridge, file picker, mic, fullscreen, links
  Net.kt                 HTTP with her device cookie (for background work)
  SyncWorker.kt          15-minute background upkeep
  media/VideoStore.kt    rules: what's kept, eviction, /dev report
  media/VideoDownloadWorker.kt  resumable full download
  media/LocalMediaServer.kt     127.0.0.1 server that plays stored files (Range/206)
  alarm/Alarms.kt        schedule → AlarmManager, ringing, OK/snooze
  alarm/AlarmWatchWorker.kt     "answered elsewhere?" while ringing
  alarm/Receivers.kt     alarm fire, notification buttons, reboot
```
