import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { DIRS } from './config';

/**
 * Dev-only playback log: each video session's stalls, where it played from
 * (network vs the app's saved file), and in which player (app WebView or a
 * browser). Her phone can't be debugged directly, so it tells us. Shown in
 * /dev; never shown to her.
 */
const FILE = path.join(DIRS.logs, 'playback.jsonl');
const MAX_FILE = 1024 * 1024;
const KEEP_LINES = 500;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

export const playbackLogRouter = Router();

playbackLogRouter.post('/playback-log', (req, res) => {
  const b = (req.body || {}) as Record<string, unknown>;
  const entry = {
    at: new Date().toISOString(),
    device: req.device?.name ?? null,
    fileId: typeof b.fileId === 'string' ? b.fileId.slice(0, 64) : null,
    source: b.source === 'disk' ? 'disk' : 'network',
    player: b.player === 'app' ? 'app' : 'browser',
    appVersion: num(b.appVersion),
    watchedMs: num(b.watchedMs),
    stalls: num(b.stalls),
    stallMs: num(b.stallMs),
    longestStallMs: num(b.longestStallMs),
    startupMs: num(b.startupMs),
    recoveries: num(b.recoveries),
    errors: num(b.errors),
    dropped: num(b.droppedFrames),
    frames: num(b.totalFrames),
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
  };
  try {
    fs.mkdirSync(DIRS.logs, { recursive: true });
    fs.appendFileSync(FILE, JSON.stringify(entry) + '\n');
    if (fs.statSync(FILE).size > MAX_FILE) {
      const lines = fs.readFileSync(FILE, 'utf8').trim().split('\n');
      fs.writeFileSync(FILE, lines.slice(-KEEP_LINES).join('\n') + '\n');
    }
  } catch {
    /* diagnostics must never break anything */
  }
  res.json({ ok: true });
});

/** Newest first. */
export function readPlaybackLog(limit: number): unknown[] {
  try {
    return fs
      .readFileSync(FILE, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .reverse()
      .map((l) => {
        try {
          return JSON.parse(l) as unknown;
        } catch {
          return { unparsed: l };
        }
      });
  } catch {
    return [];
  }
}
