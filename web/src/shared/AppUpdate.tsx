import { useEffect, useState } from 'react';
import { inNativeApp, nativeApp } from './nativeApp';
import { t } from './i18n';

type State = 'idle' | 'downloading' | 'failed';

/**
 * «Обновить приложение» — Android app only, and only when the server has a
 * newer APK than the one installed (/app.version vs the app's own
 * versionCode). Otherwise renders nothing, so it never sits there confusing
 * her. One tap downloads it and opens Android's installer in place.
 */
export function AppUpdate() {
  const [newer, setNewer] = useState(false);
  const [state, setState] = useState<State>('idle');

  useEffect(() => {
    if (!inNativeApp) return;
    let cancelled = false;
    const check = () => {
      fetch('/app.version', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((v: { versionCode?: number | null } | null) => {
          if (cancelled || !v || typeof v.versionCode !== 'number') return;
          setNewer(v.versionCode > nativeApp.appVersion());
        })
        .catch(() => { /* offline: ask again next time */ });
    };
    check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    const w = window as unknown as { __jannaUpdateState?: (s: string) => void };
    w.__jannaUpdateState = (s: string) => setState(s === 'downloading' ? 'downloading' : s === 'failed' ? 'failed' : 'idle');
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      delete w.__jannaUpdateState;
    };
  }, []);

  if (!newer) return null;

  return (
    <div className="page" style={{ paddingBottom: 0 }}>
      <div className="card stack" style={{ background: 'var(--accent-soft)', boxShadow: 'none' }}>
        <b>{t('Есть новая версия приложения.')}</b>
        {state === 'failed' ? <div>{t('Не получилось загрузить. Попробуйте ещё раз.')}</div> : null}
        <button
          className="btn btn-primary btn-big btn-block"
          disabled={state === 'downloading'}
          onClick={() => {
            setState(nativeApp.installUpdate() ? 'downloading' : 'idle');
          }}
        >
          {state === 'downloading' ? t('Загружаем обновление…') : t('Обновить приложение')}
        </button>
      </div>
    </div>
  );
}
