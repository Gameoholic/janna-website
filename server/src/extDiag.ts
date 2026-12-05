import fs from 'fs';
import path from 'path';
import { DIRS } from './config';

/**
 * Self-reports from the WhatsApp extension (extension/remote/main.js): what
 * it found on the page, and any error with its stack. It can't be debugged
 * on her PC, so it tells us. Shown in /dev. Never message text: main.js only
 * sends counts, icon names, attribute names and sanitized samples.
 */
const FILE = path.join(DIRS.logs, 'ext-diag.jsonl');
const MAX_ENTRY = 24 * 1024;
const MAX_FILE = 1024 * 1024;
const KEEP_LINES = 300;

export function appendExtDiag(raw: string, deviceOk: boolean, ua: string): void {
  let payload: unknown;
  try {
    payload = JSON.parse(raw.slice(0, MAX_ENTRY));
  } catch {
    payload = { unparsed: raw.slice(0, 2000) };
  }
  const line = JSON.stringify({ at: new Date().toISOString(), deviceOk, ua: ua.slice(0, 300), payload }) + '\n';
  try {
    fs.mkdirSync(DIRS.logs, { recursive: true });
    fs.appendFileSync(FILE, line);
    if (fs.statSync(FILE).size > MAX_FILE) {
      const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n');
      fs.writeFileSync(FILE, lines.slice(-KEEP_LINES).join('\n') + '\n');
    }
  } catch {
    /* diagnostics must never break anything */
  }
}

/** Newest first, pretty-printed for the dev panel. */
export function readExtDiag(limit: number): string {
  try {
    const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((l) => {
        try {
          return JSON.stringify(JSON.parse(l), null, 2);
        } catch {
          return l;
        }
      })
      .join('\n\n');
  } catch {
    return '(no extension reports yet)';
  }
}
