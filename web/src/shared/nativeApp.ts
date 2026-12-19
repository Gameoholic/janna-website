import type { ActiveAlarm } from './api';

/**
 * The Android app (android/) loads this same website in a WebView and adds a
 * few things a browser can't do, reachable as window.JannaAndroid. In a
 * normal browser it's absent and every helper here is a no-op, so the
 * website behaves exactly as before.
 *
 *  - Videos: the app stores played videos as real files and serves them
 *    itself (instead of the service-worker cache in mediaCache.ts).
 *  - Reminders: Web Push doesn't exist in a WebView, so the app sets real
 *    phone alarms from /api/app/schedule; the takeover here stays the UI.
 */
interface JannaAndroid {
  version(): number;
  notePlayed(id: string): void;
  noteClosed(id: string): void;
  remindersChanged(): void;
  ringingAlarms(): string;
  alarmsShown(idsJson: string): void;
  alarmHandled(id: string, action: string, failed: boolean): void;
  keepScreenOn(on: boolean): void;
  appVersion(): number;
  installUpdate(): void;
  isSaved(id: string): boolean;
  localUrl?(id: string): string;
  share?(text: string): void;
}

const bridge: JannaAndroid | null =
  typeof window !== 'undefined' ? ((window as unknown as { JannaAndroid?: JannaAndroid }).JannaAndroid ?? null) : null;

export const inNativeApp = bridge !== null;

function call(fn: (b: JannaAndroid) => void): void {
  if (!bridge) return;
  try {
    fn(bridge);
  } catch {
    /* an older app without this method — nothing to do */
  }
}

/** Opens Android's share sheet. False outside the app, or in an app too old to have it. */
export function nativeShare(text: string): boolean {
  if (!bridge || typeof bridge.share !== 'function') return false;
  try {
    bridge.share(text);
    return true;
  } catch {
    return false;
  }
}

export const nativeApp = {
  notePlayed: (id: string) => call((b) => b.notePlayed(id)),
  noteClosed: (id: string) => call((b) => b.noteClosed(id)),
  remindersChanged: () => call((b) => b.remindersChanged()),
  alarmsShown: (ids: string[]) => call((b) => b.alarmsShown(JSON.stringify(ids))),
  alarmHandled: (id: string, action: 'dismiss' | 'snooze' | 'stopped', failed = false) =>
    call((b) => b.alarmHandled(id, action, failed)),
  keepScreenOn: (on: boolean) => call((b) => b.keepScreenOn(on)),
  /** Downloads /app.apk and opens the installer; the first app version can't, so it gets the plain link. */
  installUpdate(): boolean {
    if (bridge && typeof bridge.installUpdate === 'function') {
      call((b) => b.installUpdate());
      return true; // progress comes back via window.__jannaUpdateState
    }
    window.location.href = '/app.apk';
    return false;
  },
  /** The app has this video saved in full (so it plays from the phone). */
  isSaved(id: string): boolean {
    try {
      return bridge?.isSaved(id) === true;
    } catch {
      return false;
    }
  },
  /** The phone's own URL for a fully saved video, or '' (not saved, or an app too old to have one). */
  localUrl(id: string): string {
    try {
      return (bridge && typeof bridge.localUrl === 'function' && bridge.localUrl(id)) || '';
    } catch {
      return '';
    }
  },
  /** This app's versionCode; 0 when unknown (outside the app, or an app too old to say). */
  appVersion(): number {
    try {
      return bridge?.appVersion() ?? 0;
    } catch {
      return 0;
    }
  },
  ringingAlarms(): ActiveAlarm[] {
    if (!bridge) return [];
    try {
      return JSON.parse(bridge.ringingAlarms()) as ActiveAlarm[];
    } catch {
      return [];
    }
  },
};
