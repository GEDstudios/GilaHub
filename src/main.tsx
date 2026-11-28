import '@fontsource-variable/figtree';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/frank-ruhl-libre';
import '@fontsource-variable/heebo';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/desktop.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { swContainer } from './app/runtime';
import { pageState } from './app/update';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD) {
  const sw = swContainer();
  if (sw) {
    // This page's own code, as the build named it (e.g. /assets/index-3fa1.js), and its build.
    const mine = new URL(import.meta.url).pathname;
    const myBuild = __BUILD__.split(' ')[0];
    // "A fresh version is ready: Refresh" is true or it isn't; say so only when it changes.
    let stale = false;
    const say = (now: boolean) => {
      if (now === stale) return;
      stale = now;
      window.dispatchEvent(new Event(now ? 'gila:update' : 'gila:current'));
    };
    /** The newest build there is, from the server itself (the worker's script names its build). */
    const newest = async (): Promise<string | null> => {
      try {
        const res = await fetch('/sw.js', { cache: 'no-store' });
        const m = res.ok ? /const BUILD = '([^']+)'/.exec(await res.text()) : null;
        return m && !m[1].startsWith('__') ? m[1] : null;
      } catch {
        return null;
      }
    };
    /** What the worker in charge says: does it know this page's code, and which build is it? */
    const ask = (w: ServiceWorker): Promise<{ has?: boolean; build?: string } | null> =>
      new Promise((resolve) => {
        const ch = new MessageChannel();
        const t = setTimeout(() => resolve(null), 2500);
        ch.port1.onmessage = (e) => {
          clearTimeout(t);
          resolve(e.data ?? null);
        };
        w.postMessage({ type: 'has', path: mine }, [ch.port2]);
      });
    /** Is this page an old build? (update.ts, pageState: the server decides, not the worker.) */
    const judge = async (reg: ServiceWorkerRegistration) => {
      const [latest, said] = await Promise.all([newest(), reg.active ? ask(reg.active) : Promise.resolve(null)]);
      const { state, nudge } = pageState(myBuild, latest, said, !!reg.active);
      if (state === 'stale') say(true);
      else if (state === 'current') say(false);
      if (nudge) void reg.update().catch(() => {});
    };
    // A new worker took over (it skips waiting): look again, it may be the one a refresh needs.
    sw.addEventListener('controllerchange', () => {
      void sw.getRegistration().then((reg) => reg && judge(reg));
    });
    const check = (reg: ServiceWorkerRegistration) =>
      reg
        .update()
        .catch(() => {})
        // Give a found update a moment to install and take over, then look.
        .then(() => setTimeout(() => void judge(reg), 4000));
    sw.register('/sw.js')
      .then((reg) => {
        void judge(reg);
        // Installed apps stay open for days (and iPhone resumes them without a reload):
        // look again whenever they come back, and every 15 minutes while open.
        const again = () => document.visibilityState === 'visible' && void check(reg);
        document.addEventListener('visibilitychange', again);
        window.addEventListener('focus', again);
        window.addEventListener('pageshow', again);
        setInterval(again, 15 * 60_000);
        void check(reg);
      })
      .catch((err) => console.warn('[gila] service worker', err));
  }
}
