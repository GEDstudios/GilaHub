import { useSyncExternalStore } from 'react';
import { swContainer } from './runtime';
import { watchers } from './ui/watchers';

/**
 * "Check for updates", honestly (SETTINGS §3.8, AUDIT P1-6): ask the service worker to look
 * for a new build and say what it found. Nothing here ever reloads; the person taps Refresh.
 *
 *   ready    a new version is installed (or already took over this session): Refresh to use it
 *   current  this is the newest build (also when no worker controls the page: it came from the network)
 *   offline  no connection, so we can't know
 *   failed   the check itself failed
 */
export type UpdateCheck = 'ready' | 'current' | 'offline' | 'failed';

/** The parts of a ServiceWorker / ServiceWorkerRegistration the check needs (fakes in tests). */
export interface WorkerLike {
  state: string;
  addEventListener(type: 'statechange', fn: () => void): void;
  removeEventListener(type: 'statechange', fn: () => void): void;
}
export interface RegistrationLike {
  update(): Promise<unknown>;
  installing: WorkerLike | null;
  waiting: WorkerLike | null;
}

/** Our worker skips waiting, so a found update activates within moments. */
const UPDATE_WAIT_MS = 8000;

/** Resolves true once the worker is activated, false if it was thrown away; at most `ms`. */
function settled(w: WorkerLike, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(t);
      w.removeEventListener('statechange', on);
      resolve(ok);
    };
    const on = () => {
      if (w.state === 'activated') done(true);
      else if (w.state === 'redundant') done(false);
    };
    // Still installing when time runs out: it is on its way, so a refresh will pick it up.
    const t = setTimeout(() => done(true), ms);
    w.addEventListener('statechange', on);
    on();
  });
}

export async function checkForUpdate(env: {
  online: boolean;
  /** A new version already took over this session (the gila:update event). */
  alreadyReady: boolean;
  registration: () => Promise<RegistrationLike | null | undefined>;
  waitMs?: number;
}): Promise<UpdateCheck> {
  if (env.alreadyReady) return 'ready';
  if (!env.online) return 'offline';
  let reg: RegistrationLike | null | undefined;
  try {
    reg = await env.registration();
    if (!reg) return 'current';
    await reg.update();
  } catch {
    return 'failed';
  }
  const incoming = reg.installing ?? reg.waiting;
  if (!incoming) return 'current';
  return (await settled(incoming, env.waitMs ?? UPDATE_WAIT_MS)) ? 'ready' : 'failed';
}

// ---------------------------------------------------------------- is this page an old build?

/**
 * Is the page on screen an older build than the newest? The server decides, not the worker: the
 * worker is a program of its own that can be a visit behind (or ahead of) the page, and a page
 * that asked it alone could be told it was stale when it was the newest, with no refresh able
 * to fix that.
 *   current  this page is the newest: nothing to refresh, whatever the worker is
 *   stale    a newer build exists and the worker that serves the page is it: Refresh shows it
 *   wait     a newer build exists, but the worker in charge isn't it yet: a refresh would only
 *            bring this page back, so the worker is updated first
 *   unknown  the server couldn't be reached and the worker has nothing to say against the page
 * `nudge`: the worker should be asked to update (it's behind the newest).
 */
export function pageState(
  mine: string,
  latest: string | null,
  worker: { has?: boolean; build?: string } | null,
  hasWorker: boolean,
): { state: 'current' | 'stale' | 'wait' | 'unknown'; nudge: boolean } {
  // Offline (or the server can't say): a worker that doesn't know this page's code means the page is old.
  if (!latest) return { state: worker?.has === false ? 'stale' : 'unknown', nudge: false };
  if (latest === mine) return { state: 'current', nudge: !!worker?.build && worker.build !== latest };
  if (!hasWorker || worker?.build === latest) return { state: 'stale', nudge: false };
  return { state: 'wait', nudge: true };
}

/**
 * Registers the worker and keeps asking whether this page (`mine`: its script's path) is still
 * the newest: now, whenever the app comes back to the front, and every 15 minutes while it's
 * open (installed apps stay open for days, and an iPhone resumes them without a reload). Says
 * so with gila:update, and takes it back with gila:current.
 */
export function watchForUpdates(mine: string): void {
  const sw = swContainer();
  if (!sw) return;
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
  /** Is this page an old build? (pageState: the server decides, not the worker.) */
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
      const again = () => document.visibilityState === 'visible' && void check(reg);
      document.addEventListener('visibilitychange', again);
      window.addEventListener('focus', again);
      window.addEventListener('pageshow', again);
      setInterval(again, 15 * 60_000);
      void check(reg);
    })
    .catch((err) => console.warn('[gila] service worker', err));
}

// ---------------------------------------------------------------- "a new version took over"

let ready = false;
const { tell, watch } = watchers();

if (typeof window !== 'undefined') {
  // main.tsx says when this page is an older build than the newest (gila:update), and takes it
  // back if it turns out not to be (gila:current).
  const set = (now: boolean) => () => {
    ready = now;
    tell();
  };
  window.addEventListener('gila:update', set(true));
  window.addEventListener('gila:current', set(false));
}

export function updateReady(): boolean {
  return ready;
}

/** True once a new version has taken over this page (main.tsx fires gila:update). */
export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    watch,
    () => ready,
  );
}
