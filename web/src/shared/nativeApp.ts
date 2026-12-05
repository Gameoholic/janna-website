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

export const nativeApp = {
  notePlayed: (id: string) => call((b) => b.notePlayed(id)),
  noteClosed: (id: string) => call((b) => b.noteClosed(id)),
  remindersChanged: () => call((b) => b.remindersChanged()),
  alarmsShown: (ids: string[]) => call((b) => b.alarmsShown(JSON.stringify(ids))),
  alarmHandled: (id: string, action: 'dismiss' | 'snooze' | 'stopped', failed = false) =>
    call((b) => b.alarmHandled(id, action, failed)),
  keepScreenOn: (on: boolean) => call((b) => b.keepScreenOn(on)),
  ringingAlarms(): ActiveAlarm[] {
    if (!bridge) return [];
    try {
      return JSON.parse(bridge.ringingAlarms()) as ActiveAlarm[];
    } catch {
      return [];
    }
  },
};
