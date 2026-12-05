import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { db, getSetting, setSetting } from './db';
import { token } from './util';
import type { DeviceRow } from './auth';

/**
 * Chrome extension → her API (docs/EXTENSION.md, step 2).
 *
 * The extension's code runs inside web.whatsapp.com (isolated world), so its
 * requests to her server are cross-origin: CORS applies, and her SameSite=Lax
 * device cookie is NOT sent. Instead, /ext/main.js — fetched by the shell's
 * background page, which DOES carry the cookie — gets a per-device token
 * baked in that is valid for today and yesterday. The extension sends it as
 * X-Janna-Ext. Only a small allowlist of Файлы endpoints accepts it.
 *
 * Why it's safe enough: the token is only ever embedded when the real device
 * cookie came with the request, lives in a closure in the extension's
 * isolated world (WhatsApp's page JS can't read it), and expires in ≤2 days.
 */

const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
const DAY_MS = 24 * 3600 * 1000;

/** What the extension may call (method + path under /api). */
const ALLOWED: [string, RegExp][] = [
  ['GET', /^\/state$/],
  ['POST', /^\/folders$/],
  ['POST', /^\/upload$/],
  ['POST', /^\/uploads\/init$/],
  ['POST', /^\/uploads\/[\w-]+\/chunk\/\d+$/],
  ['POST', /^\/uploads\/[\w-]+\/abort$/],
  ['POST', /^\/upload\/chunked$/],
];

function secret(): string {
  let s = getSetting('ext_secret');
  if (!s) {
    s = token();
    setSetting('ext_secret', s);
  }
  return s;
}

function sign(deviceId: string, day: number): string {
  return crypto.createHmac('sha256', secret()).update(`${deviceId}.${day}`).digest('base64url');
}

export function extTokenFor(deviceId: string): string {
  const day = Math.floor(Date.now() / DAY_MS);
  return `${deviceId}.${day}.${sign(deviceId, day)}`;
}

export function deviceForExtToken(raw: string): DeviceRow | undefined {
  const parts = raw.split('.');
  if (parts.length !== 3) return undefined;
  const [deviceId, dayStr, sig] = parts;
  const day = Number(dayStr);
  const today = Math.floor(Date.now() / DAY_MS);
  if (!Number.isInteger(day) || day < today - 1 || day > today) return undefined;
  const want = Buffer.from(sign(deviceId, day));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return undefined;
  return db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as DeviceRow | undefined;
}

/**
 * Mounted on /api before deviceAuth. Requests from WhatsApp Web get CORS and
 * token auth (sets req.device, which deviceAuth then accepts); everything
 * else passes through untouched.
 */
export function extBridge(req: Request, res: Response, next: NextFunction): void {
  if (req.headers.origin !== WHATSAPP_ORIGIN) {
    next();
    return;
  }
  res.set('Access-Control-Allow-Origin', WHATSAPP_ORIGIN);
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Methods', 'GET, POST');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Janna-Ext');
  res.set('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  const allowed = ALLOWED.some(([m, re]) => m === req.method && re.test(req.path));
  const raw = String(req.headers['x-janna-ext'] || '');
  const device = allowed && raw ? deviceForExtToken(raw) : undefined;
  if (!device) {
    res.status(401).json({ error: 'no_device', message: 'Обновите страницу WhatsApp и попробуйте ещё раз.' });
    return;
  }
  req.device = device;
  next();
}
