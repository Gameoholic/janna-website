import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import { APK_FILE } from '../config';
import { db } from '../db';
import { alarmPayload, getLeadTimes, ReminderRow } from '../scheduler';
import { now, ruDate, ruIn, ruTime } from '../util';

/**
 * What the Android app (android/) needs beyond the website's own API.
 *
 * Web Push doesn't exist inside an Android WebView, so the app can't be woken
 * by the server the way the PWA is. Instead it asks for the whole upcoming
 * schedule and sets real alarm-clock alarms on the phone (AlarmManager), which
 * ring on time even when the app is closed, the phone is locked, or there is
 * no signal at that moment (P9). Every string she sees is composed here, in
 * Russian, exactly as the push notifications word them.
 */
export const appRouter = Router();

appRouter.get('/app/schedule', (_req, res) => {
  const nowMs = now();
  const rows = db.prepare('SELECT * FROM reminders ORDER BY due_at ASC').all() as ReminderRow[];
  const leads = getLeadTimes();
  const alarms = [];
  const heads = [];
  for (const rem of rows) {
    const payload = alarmPayload(rem);
    const at = rem.status === 'snoozed' && rem.snooze_until ? rem.snooze_until : rem.due_at;
    alarms.push({
      ...payload,
      at,
      status: rem.status,
      title: '⏰ Напоминание',
      body: `${rem.text}\n${ruTime(rem.due_at)}`,
    });
    if (rem.status !== 'scheduled') continue;
    for (const lead of leads) {
      const leadAt = rem.due_at - lead;
      // Same rule as the server's lead pushes (scheduler.ts): only when the
      // reminder existed before the window opened, never in its last minute.
      if (leadAt <= nowMs || leadAt < rem.created_at || rem.due_at <= leadAt + 60_000) continue;
      heads.push({
        id: rem.id,
        at: leadAt,
        title: `Скоро: ${rem.text}`,
        body: `${ruIn(lead)} — ${ruDate(rem.due_at)}, ${ruTime(rem.due_at)}`,
      });
    }
  }
  res.json({ now: nowMs, alarms, leads: heads });
});

/**
 * Android App Links: lets the phone open the one-time setup link
 * (/setup/<code>) straight in the app instead of Chrome, so the app gets the
 * device cookie (P7 — no login screen). The fingerprint is the app's release
 * signing certificate (public information, see android/README.md).
 */
const ANDROID_PACKAGE = 'online.jannawebsite.app';
const ANDROID_CERT_SHA256 = (
  process.env.ANDROID_CERT_SHA256 ||
  '15:C2:44:2C:14:08:27:96:5D:5A:68:1F:E9:4C:A8:9A:2F:0D:61:A7:FD:F4:29:EB:17:F3:80:D0:50:98:40:08'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const assetLinksRouter = Router();

assetLinksRouter.get('/.well-known/assetlinks.json', (_req, res) => {
  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: ANDROID_CERT_SHA256 },
    },
  ]);
});

/**
 * GET /app.apk — the signed «Мой Диск» APK, so installing or updating is one
 * tap on a link. Public on purpose: the APK holds no secrets, and it does
 * nothing until a setup link connects the device.
 */
/**
 * GET /app.version — {versionCode, versionName} of the APK served at /app.apk
 * (written next to it by the gradle `dist` task). The app compares it with
 * its own and shows «Обновить приложение» only when this one is newer.
 */
assetLinksRouter.get('/app.version', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(path.dirname(APK_FILE), 'version.json'), 'utf8')) as {
      versionCode?: unknown;
      versionName?: unknown;
    };
    if (typeof raw.versionCode !== 'number' || !fs.existsSync(APK_FILE)) throw new Error('no apk');
    res.json({ versionCode: raw.versionCode, versionName: String(raw.versionName ?? '') });
  } catch {
    res.status(404).json({ versionCode: null });
  }
});

assetLinksRouter.get('/app.apk', (_req, res) => {
  if (!fs.existsSync(APK_FILE)) {
    res.status(404).type('text/plain; charset=utf-8').send('Приложение пока недоступно.');
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.type('application/vnd.android.package-archive');
  res.download(APK_FILE, 'MoyDisk.apk');
});
