import { inNativeApp, nativeApp } from './nativeApp';
import { isLocalSrc, mediaIdFromSrc } from './mediaCache';

/**
 * Dev-only playback log (server/src/playbackLog.ts → /dev): for each stretch
 * of watching, how often and how long the picture stalled, where the video
 * came from (network, or the Android app's saved file) and in which player.
 * Her phone can't be debugged directly — this is how it tells us. Nothing is
 * shown to her.
 */
export function trackPlayback(media: HTMLMediaElement, src: string): () => void {
  const fileId = mediaIdFromSrc(src);
  if (!fileId) return () => undefined;

  let watchedMs = 0;
  let stalls = 0;
  let stallMs = 0;
  let longestStallMs = 0;
  let startupMs: number | null = null;
  let recoveries = 0;
  let errors = 0;
  let playRequestedAt = 0;
  let stallStart = 0;
  let lastTick = 0;
  let loads = 0;

  const now = () => performance.now();

  const endStall = () => {
    if (!stallStart) return;
    const d = now() - stallStart;
    stallStart = 0;
    if (d < 250) return; // a blink, not a stall
    stalls += 1;
    stallMs += d;
    longestStallMs = Math.max(longestStallMs, d);
  };

  const onPlay = () => {
    playRequestedAt = now();
  };
  const onPlaying = () => {
    if (startupMs === null && playRequestedAt) startupMs = now() - playRequestedAt;
    endStall();
    lastTick = now();
  };
  const onWaiting = () => {
    if (media.paused || media.seeking || startupMs === null) return;
    if (!stallStart) stallStart = now();
  };
  const onTime = () => {
    const t = now();
    if (!media.paused && lastTick && !stallStart) watchedMs += Math.min(t - lastTick, 1000);
    lastTick = t;
  };
  const onPause = () => {
    endStall();
    lastTick = 0;
  };
  const onError = () => {
    errors += 1;
  };
  const onLoadStart = () => {
    loads += 1;
    if (loads > 1) recoveries += 1; // the player reloaded the file to get past a stall/error
  };

  const flush = () => {
    if (stallStart) endStall();
    if (watchedMs < 2000 && stalls === 0 && errors === 0) return;
    const q = (media as HTMLVideoElement).getVideoPlaybackQuality?.();
    const source: 'disk' | 'network' = isLocalSrc(media.currentSrc) ? 'disk' : 'network';
    const body = {
      fileId,
      source,
      player: inNativeApp ? 'app' : 'browser',
      appVersion: inNativeApp ? nativeApp.appVersion() : null,
      watchedMs,
      stalls,
      stallMs,
      longestStallMs,
      startupMs,
      recoveries,
      errors,
      droppedFrames: q?.droppedVideoFrames ?? null,
      totalFrames: q?.totalVideoFrames ?? null,
    };
    watchedMs = 0;
    stalls = 0;
    stallMs = 0;
    longestStallMs = 0;
    recoveries = 0;
    errors = 0;
    startupMs = startupMs === null ? null : 0;
    fetch('/api/playback-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => undefined);
  };

  const onHidden = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  const timer = window.setInterval(flush, 120000);

  media.addEventListener('play', onPlay);
  media.addEventListener('playing', onPlaying);
  media.addEventListener('waiting', onWaiting);
  media.addEventListener('timeupdate', onTime);
  media.addEventListener('pause', onPause);
  media.addEventListener('error', onError);
  media.addEventListener('loadstart', onLoadStart);
  document.addEventListener('visibilitychange', onHidden);

  return () => {
    window.clearInterval(timer);
    media.removeEventListener('play', onPlay);
    media.removeEventListener('playing', onPlaying);
    media.removeEventListener('waiting', onWaiting);
    media.removeEventListener('timeupdate', onTime);
    media.removeEventListener('pause', onPause);
    media.removeEventListener('error', onError);
    media.removeEventListener('loadstart', onLoadStart);
    document.removeEventListener('visibilitychange', onHidden);
    flush();
  };
}
