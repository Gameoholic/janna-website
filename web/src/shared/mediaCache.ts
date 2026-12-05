/*
 * Offline videos — the page's part, which is now only telling the Android
 * app what she plays.
 *
 * The website used to keep played videos in a piece-by-piece cache served
 * back through the service worker. Daniel measured it: with that cache on,
 * videos stuttered on fast Wi-Fi; with it off they played perfectly. So the
 * website no longer caches videos at all — the player always goes straight
 * to the network (sw.js leaves /api/media alone and deletes the old caches).
 *
 * In the Android app (android/), every video she plays is saved as a real
 * file in the background and played from the phone once complete
 * (VideoStore.kt). These calls are how the app hears about it; in a browser
 * they do nothing.
 */
import { inNativeApp, nativeApp } from './nativeApp';

export function mediaIdFromSrc(src: string): string | null {
  const m = /^\/api\/media\/([^/?#]+)$/.exec(src);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * What the player should load: in the app, a fully saved video comes from the
 * phone's own server (http://127.0.0.1…, LocalMediaServer.kt); anything else
 * (or in a browser) is `src` itself, from the network.
 */
export function playableSrc(src: string): string {
  const id = mediaIdFromSrc(src);
  return (id && inNativeApp && nativeApp.localUrl(id)) || src;
}

/** The player is reading the phone's saved copy, not the network. */
export function isLocalSrc(src: string): boolean {
  return src.indexOf('http://127.0.0.1:') === 0;
}

/** Kept for AppShell's call; there is nothing to start on the page any more. */
export function startMediaCache(): void {
  /* no-op */
}

/** She pressed play on `src`: the app saves it to the phone (in the background). */
export function notePlayed(src: string): void {
  const id = mediaIdFromSrc(src);
  if (id && inNativeApp) nativeApp.notePlayed(id);
}

/** She paused: nothing is "on screen" for the app's eviction to protect. */
export function notePaused(src: string): void {
  const id = mediaIdFromSrc(src);
  if (id && inNativeApp) nativeApp.noteClosed(id);
}

/** The player for `src` went away. */
export function noteClosed(src: string): void {
  const id = mediaIdFromSrc(src);
  if (id && inNativeApp) nativeApp.noteClosed(id);
}
