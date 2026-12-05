import path from 'path';
import fs from 'fs';

const ROOT = path.resolve(__dirname, '..', '..');

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');

export const WEB_DIST = process.env.WEB_DIST
  ? path.resolve(process.env.WEB_DIST)
  : path.join(ROOT, 'web', 'dist');

export const PORT = Number(process.env.PORT || 8077);

// Public origin used when composing absolute URLs (share links, setup links).
// Behind the Cloudflare Tunnel this should be e.g. https://example.com
export const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || '';

export const DIRS = {
  db: path.join(DATA_DIR, 'db'),
  media: path.join(DATA_DIR, 'media'),
  thumbs: path.join(DATA_DIR, 'thumbs'),
  playback: path.join(DATA_DIR, 'playback'),
  editorSources: path.join(DATA_DIR, 'editor', 'sources'),
  editorOutputs: path.join(DATA_DIR, 'editor', 'outputs'),
  trash: path.join(DATA_DIR, 'trash'),
  logs: path.join(DATA_DIR, 'logs'),
  tmp: path.join(DATA_DIR, 'tmp'),
  voiceTmp: path.join(DATA_DIR, 'voice', 'tmp'),
  whisperCache: path.join(DATA_DIR, 'whisper-cache'),
};

export function ensureDirs(): void {
  for (const dir of Object.values(DIRS)) fs.mkdirSync(dir, { recursive: true });
}

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

// Local Голос (voice-to-text) transcription. whisper_service.py is spawned
// as a child process and talks over localhost only — never exposed publicly.
export const PYTHON = process.env.PYTHON_PATH || 'python3';
export const WHISPER_SERVICE_PORT = Number(process.env.WHISPER_SERVICE_PORT || 8078);
export const WHISPER_SERVICE_URL = `http://127.0.0.1:${WHISPER_SERVICE_PORT}`;
export const WHISPER_DEFAULT_MODEL = process.env.WHISPER_DEFAULT_MODEL || 'small';

// Admin panel "Deploy from GitHub" — talks to the updater sidecar (see
// deploy/updater/). Blank UPDATER_URL means the feature is simply hidden.
export const UPDATER_URL = process.env.UPDATER_URL || '';
export const UPDATER_TOKEN = process.env.UPDATER_TOKEN || '';

// Timezone used for Russian-language date strings composed on the server
// (push notification bodies). Defaults to the server's local timezone.
export const TIMEZONE = process.env.TZ_NAME || Intl.DateTimeFormat().resolvedOptions().timeZone;

// Chrome extension (docs/EXTENSION.md): the unpacked shell folder and the
// remote logic it fetches at runtime (served by routes/ext.ts).
export const EXTENSION_DIR = process.env.EXTENSION_DIR
  ? path.resolve(process.env.EXTENSION_DIR)
  : path.join(ROOT, 'extension');

/** The signed Android APK, committed so a deploy serves it at /app.apk. */
export const APK_FILE = process.env.APK_FILE
  ? path.resolve(process.env.APK_FILE)
  : path.join(ROOT, 'android', 'release', 'MoyDisk.apk');
