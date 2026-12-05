import express, { Router } from 'express';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { EXTENSION_DIR, PUBLIC_ORIGIN } from '../config';
import { deviceForExtToken, extTokenFor } from '../extAuth';
import { appendExtDiag } from '../extDiag';
import { COOKIE_DEVICE, findDeviceByToken } from '../auth';
import { log } from '../log';

/**
 * Chrome extension support (docs/EXTENSION.md). Public on purpose: the logic
 * is not secret, and anything touching her data will still go through /api
 * with the device cookie.
 *
 * GET /ext/main.js   — the extension's logic. The thin shell on her PC fetches
 *                      this and injects it into WhatsApp Web, so a deploy
 *                      updates the extension. Read per request, never cached.
 * GET /ext/shell.zip — the unpacked shell folder, for installing on her PC.
 */
export const extRouter = Router();

const LOGIC_FILE = path.join(EXTENSION_DIR, 'remote', 'main.js');
const SHELL_DIR = path.join(EXTENSION_DIR, 'shell');

extRouter.get('/ext/main.js', (req, res) => {
  let src: string;
  try {
    src = fs.readFileSync(LOGIC_FILE, 'utf8');
  } catch (err) {
    log.error(`ext: cannot read ${LOGIC_FILE}: ${(err as Error).message}`);
    res.status(503).type('application/javascript').send('/* unavailable */');
    return;
  }
  const raw = req.cookies?.[COOKIE_DEVICE];
  const device = raw ? findDeviceByToken(raw) : undefined;
  // The token changes once a day, so the shell re-injects once a day.
  const extToken = device ? extTokenFor(device.id) : '';
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
  const origin = PUBLIC_ORIGIN || `${proto}://${req.get('host')}`;
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript').send(
    src
      .split('__JANNA_DEVICE__').join(device ? 'true' : 'false')
      .split('__JANNA_EXT_TOKEN__').join(extToken)
      .split('__JANNA_ORIGIN__').join(origin)
  );
});

/**
 * POST /ext/diag — the extension's self-report (extDiag.ts, shown in /dev).
 * Sent as text/plain so it's a "simple" CORS request (no preflight), and
 * accepted even without a valid token: a broken token is one of the things
 * it needs to report. Size-capped and rate-limited; write-only.
 */
let diagWindowStart = 0;
let diagCount = 0;
extRouter.post('/ext/diag', express.text({ type: '*/*', limit: '32kb' }), (req, res) => {
  if (req.headers.origin === 'https://web.whatsapp.com') {
    res.set('Access-Control-Allow-Origin', 'https://web.whatsapp.com');
    res.set('Vary', 'Origin');
  }
  const t = Date.now();
  if (t - diagWindowStart > 3600_000) {
    diagWindowStart = t;
    diagCount = 0;
  }
  if (++diagCount > 120) {
    res.status(429).end();
    return;
  }
  const token = String(req.query.t || '');
  appendExtDiag(typeof req.body === 'string' ? req.body : '', !!(token && deviceForExtToken(token)), String(req.headers['user-agent'] || ''));
  res.status(204).end();
});

extRouter.get('/ext/shell.zip', (_req, res) => {
  try {
    const zip = new AdmZip();
    zip.addLocalFolder(SHELL_DIR, 'janna-extension');
    res.set('Cache-Control', 'no-store');
    res.attachment('janna-extension.zip');
    res.type('application/zip').send(zip.toBuffer());
  } catch (err) {
    log.error(`ext: cannot zip ${SHELL_DIR}: ${(err as Error).message}`);
    res.status(503).send('Недоступно.');
  }
});
