import { Hub } from '../core/hub';
import { sealJSON } from '../core/crypto';
import { IdbPersistence, MemoryPersistence, type Persistence } from '../core/db';
import type { Scope } from '../core/model';
import { api, authToken, keyring, readableScopes, relayAvailable, saveSession, type Session } from '../core/session';
import { Store } from '../core/store';
import { SyncClient } from '../core/sync';
import { pinsOf, setPins, MAX_PINS } from './tabs';
import { bindUserPrefs } from './userPrefs';
import { quietly } from '../core/history';
import { listKey } from '../core/keys';

/** Everything the running app needs, created once per session. */
export interface Runtime {
  persistence: Persistence;
  session: Session;
  store: Store;
  hub: Hub;
  sync: SyncClient | null;
  /** Is a relay reachable for this household? (false = local-only) */
  relay: boolean;
  ensureSync: () => Promise<void>;
  onRelay: (fn: () => void) => () => void;
}

export async function openPersistence(): Promise<Persistence> {
  try {
    if (typeof indexedDB === 'undefined') throw new Error('no idb');
    return await IdbPersistence.open();
  } catch {
    return new MemoryPersistence();
  }
}

export async function startRuntime(persistence: Persistence, session: Session): Promise<Runtime> {
  const store = await Store.load(persistence, session.deviceId, readableScopes(session));
  const hub = new Hub(store, session.memberId);
  hub.renameOldDefaults();
  hub.uniformProjects();
  hub.endAwayMode();
  hub.stockInPlace();
  // Two devices nested two tasks (or two folders) under each other at once: opened up the same
  // way on each of them, as soon as it shows (what arrives, an undo, a restore). Upkeep, never an
  // undo step.
  const mend = () =>
    void quietly(store, () => {
      hub.mendTree();
      hub.mendFolders();
    });
  mend();
  store.subscribe(mend);
  const relayListeners = new Set<() => void>();

  /**
   * Once what I already have has arrived (the first sync, or none to wait for): my preferences
   * follow me from here on, and my private To-Do is made if I've never had one, pinned first.
   */
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    bindUserPrefs(hub);
    const personal = () =>
      quietly(store, () => {
        const made = hub.ensurePersonalFolder();
        if (!made) return;
        const pins = pinsOf(hub);
        if (pins.length < MAX_PINS) setPins(hub, [listKey(made), ...pins]);
      });
    // A brand-new me (onboarding) isn't written yet: wait for it.
    if (hub.me()) personal();
    else {
      const off = store.subscribe(() => {
        if (!hub.me()) return;
        off();
        personal();
      });
    }
  };

  const rt: Runtime = {
    persistence,
    session,
    store,
    hub,
    sync: null,
    relay: false,
    onRelay: (fn) => {
      relayListeners.add(fn);
      return () => relayListeners.delete(fn);
    },
    ensureSync: async () => {
      if (rt.sync) {
        rt.sync.poke();
        return;
      }
      const everSynced = (await persistence.getMeta<boolean>('everSynced')) ?? false;
      // Has this device ever had the whole backlog? A device from before this was recorded has.
      const caughtUp = (await persistence.getMeta<boolean>('caughtUp')) ?? everSynced;
      const available = await relayAvailable(session.apiBase);
      if (!available && !(everSynced && !navigator.onLine)) {
        // On this device only (no relay): it's all here already.
        if (!everSynced) settle();
        return;
      }
      rt.relay = true;
      if (!everSynced) await persistence.commit({ meta: { everSynced: true, caughtUp: false } });
      const sync = new SyncClient(store, persistence, {
        apiBase: session.apiBase,
        householdId: session.householdId,
        token: await authToken(session),
        deviceId: session.deviceId,
        memberId: session.memberId,
        keyring: keyring(session),
        label: { name: deviceLabel() },
      });
      // Removed from my devices on another of mine: this one forgets the household, as Reset does.
      sync.onRemoved = () => void forget(rt);
      rt.sync = sync;
      await sync.start();
      // A device that has been here before has what's mine already: no waiting (it may be offline).
      if (caughtUp) settle();
      // What arrives may be from an older app: tidy it once it's all here. A new device settles
      // only now, so it never stamps its defaults over preferences (or makes a second private
      // To-Do beside the one) that just hadn't arrived yet.
      void sync.whenCaughtUp().then(async () => {
        hub.renameOldDefaults();
        hub.uniformProjects();
        hub.endAwayMode();
        hub.stockInPlace();
        if (!caughtUp) await persistence.commit({ meta: { caughtUp: true } });
        settle();
        void noteRecovery(rt);
      });
      for (const fn of relayListeners) fn();
      void registerPush(rt);
    },
  };
  await saveSession(persistence, session);
  void rt.ensureSync();
  return rt;
}

/** What this device is called in my list of devices: its kind, and the browser when it's a computer. */
export function deviceLabel(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): string {
  const touchMac = /Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || touchMac ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'A device';
  if (/iPhone|iPad|Android/.test(ua) || touchMac) return kind;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${kind} · ${browser}` : kind;
}

/** This device was removed (from another of mine): forget everything here and start over. */
async function forget(rt: Runtime): Promise<void> {
  await disablePush(rt).catch(() => {});
  await rt.persistence.wipe();
  try {
    localStorage.clear();
  } catch {
    /* storage blocked */
  }
  location.href = '/';
}

/**
 * The hub keeps track of which recovery copies are this household's, so the off-site copy can
 * take them along. One made before it kept track is named to it once (per device, per code).
 */
async function noteRecovery(rt: Runtime): Promise<void> {
  const rid = rt.hub.me()?.recoveryId;
  if (!rid || (await rt.persistence.getMeta<string>('recoveryNoted')) === rid) return;
  try {
    await api(rt.session, 'recnote', { method: 'POST', body: JSON.stringify({ rid }) });
    await rt.persistence.commit({ meta: { recoveryNoted: rid } });
  } catch {
    /* offline, or a hub from before this: next time */
  }
}

// ---------------------------------------------------------------- push

/** Service worker container, or null where unavailable (sandboxed frames throw on access). */
export function swContainer(): ServiceWorkerContainer | null {
  try {
    return 'serviceWorker' in navigator ? navigator.serviceWorker : null;
  } catch {
    return null;
  }
}

export type PushState = 'on' | 'off' | 'denied' | 'unsupported' | 'install' | 'no-relay';

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export async function pushState(rt: Runtime): Promise<PushState> {
  const sw = swContainer();
  if (!sw || !('Notification' in window)) return isIOS() && !isStandalone() ? 'install' : 'unsupported';
  if (!('PushManager' in window)) return isIOS() && !isStandalone() ? 'install' : 'unsupported';
  if (!rt.relay) return 'no-relay';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await sw.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** What became of the last notification for this device: at the hub (sent, or turned away) and here. */
export interface PushLog {
  /** The hub holds a subscription for this device. */
  on: boolean;
  last: { at: number; status: number; why?: string } | null;
  here: { at: number; shown: boolean; why?: string } | null;
}

export async function pushLog(rt: Runtime): Promise<PushLog | null> {
  try {
    const hub = await api<Omit<PushLog, 'here'>>(rt.session, `pushlog?dev=${encodeURIComponent(rt.session.deviceId)}`);
    // The worker's own note of it (sw.js, `logPush`).
    const kept = await caches
      .open('gila-runtime')
      .then((c) => c.match('/__last-push'))
      .catch(() => undefined);
    return { ...hub, here: kept ? ((await kept.json()) as PushLog['here']) : null };
  } catch {
    return null;
  }
}

function urlB64ToUint8Array(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Ask permission (only when the person sets their first reminder) and register push. */
export async function enablePush(rt: Runtime): Promise<PushState> {
  const state = await pushState(rt);
  if (state === 'unsupported' || state === 'install' || state === 'no-relay' || state === 'denied') return state;
  if (state === 'off') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  }
  return (await registerPush(rt, true)) ? 'on' : 'off';
}

/** false only when we know the keys differ (some browsers don't report the key: then trust it). */
function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true;
  if (a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  for (let i = 0; i < x.length; i++) if (x[i] !== b[i]) return false;
  return true;
}

/**
 * Make sure this device's push subscription is the one the hub can use: signed for the hub's
 * current key, and stored under this household and this person. Each household has its own key,
 * so a phone that subscribed before joining (or before a reset) holds a subscription the hub
 * can't send to; that one is replaced. Safe to call often. `create` subscribes if there is none;
 * `fresh` replaces the subscription even when it looks right (the push service refused it).
 */
async function registerPush(rt: Runtime, create = false, fresh = false): Promise<boolean> {
  try {
    const sw = swContainer();
    if (!rt.relay || !sw || !('PushManager' in window) || Notification.permission !== 'granted') return false;
    // Notifications were on here and the phone has since dropped the subscription (an iPhone does
    // after a few pushes that showed nothing): take it up again without being asked.
    create ||= (await rt.persistence.getMeta<boolean>('pushOn')) === true;
    const reg = await sw.ready;
    const key = urlB64ToUint8Array((await api<{ publicKey: string }>(rt.session, 'vapid')).publicKey);
    let sub = await reg.pushManager.getSubscription();
    // The push service told the hub this subscription is gone, and the hub forgot it: sending the
    // same one again would sign up a dead address.
    const log = sub && !fresh ? await pushLog(rt) : null;
    if (log && !log.on && (log.last?.status === 404 || log.last?.status === 410)) fresh = true;
    if (sub && (fresh || !sameKey(sub.options?.applicationServerKey, key))) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
      create = true;
    }
    if (!sub && !create) return false;
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api(rt.session, 'subscribe', {
      method: 'POST',
      // v: what this app's worker understands (2: several notes in one push, worker/bundle.ts;
      // 3: "there's mail", which it adds by itself, sw.js `collect`).
      body: JSON.stringify({ dev: rt.session.deviceId, member: rt.session.memberId, sub: sub.toJSON(), v: 3 }),
    });
    await rt.persistence.commit({ meta: { pushOn: true } });
    return true;
  } catch {
    return false;
  }
}

type TestPush =
  | { kind: 'sent' }
  | { kind: 'not-registered' }
  | { kind: 'refused'; status: number }
  | { kind: 'offline' };

/** Send a test to this device only, and say truthfully what happened. */
export async function testPush(rt: Runtime): Promise<TestPush> {
  const once = async (): Promise<TestPush> => {
    // As a real reminder from one of my folders would look: its colour, its icon.
    const folder = rt.hub.lists().find((l) => (l.icon ?? '').trim() && l.icon !== 'i:folder') ?? rt.hub.lists()[0];
    const payload = await sealNote(rt, {
      title: 'This is how it looks',
      body: folder ? `Now · ${folder.name}` : 'Now',
      url: '/settings',
      tag: 'test',
      kind: 'test',
      face: folder ? { c: folder.color, ...((folder.icon ?? '').trim() && folder.icon !== 'i:folder' ? { i: folder.icon } : {}) } : { c: rt.hub.me()?.color ?? 'lemon' },
    });
    const res = await api<{ sent: number; tried: number; statuses?: number[] }>(rt.session, 'notify', {
      method: 'POST',
      body: JSON.stringify({ members: [rt.session.memberId], dev: rt.session.deviceId, payload, topic: 'test' }),
    });
    if (res.sent > 0) return { kind: 'sent' };
    if (!res.tried) return { kind: 'not-registered' };
    return { kind: 'refused', status: res.statuses?.[0] ?? 0 };
  };
  try {
    const first = await once();
    if (first.kind === 'sent') return first;
    // Re-register (a fresh subscription when the old one was refused or missing) and try once more.
    if (!(await registerPush(rt, true, first.kind === 'refused'))) return first;
    return await once();
  } catch {
    return { kind: 'offline' };
  }
}

export async function disablePush(rt: Runtime): Promise<void> {
  const reg = await swContainer()?.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  await sub?.unsubscribe();
  await rt.persistence.commit({ meta: { pushOn: false } });
  if (rt.relay) await api(rt.session, 'unsubscribe', { method: 'POST', body: JSON.stringify({ dev: rt.session.deviceId }) }).catch(() => {});
}

/**
 * What a notification is about, so the phone and the app can each show it as that thing:
 * a reminder of a task, my person asking, having done it (or sending it back), a note left for
 * me, them being on a folder now, something urgent added while I'm on one, something they added
 * (what they ticked off is a `did`, as when I'd asked for it), the week's question, and their
 * answer to it.
 */
type NoteKind = 'reminder' | 'ask' | 'did' | 'back' | 'note' | 'onit' | 'urgent' | 'added' | 'question' | 'answer' | 'test';

export interface NotePayload {
  title: string;
  body?: string;
  url?: string;
  tag?: string;
  kind?: NoteKind;
  /** Who it's from (a member's id): it wears their colour. */
  from?: string;
  /** A reminder's "later": an hour on (it has a time), or tomorrow (it has only a day). */
  later?: 'hour' | 'day';
  /** Done, and waiting for my OK. */
  ok?: boolean;
  /**
   * Its picture on the phone: a colour (one of ours, by name) with either a glyph on it (`i`:
   * "i:cart", "x:acorn", or an emoji: a task's folder) or a letter (`t`: a person's initial).
   */
  face?: { c: string; i?: string; t?: string };
}

/** Seal a notification so only household devices (or only my own) can read it. */
export async function sealNote(rt: Runtime, note: NotePayload, scope: Scope = 'h'): Promise<string> {
  const key = keyring(rt.session)[scope];
  if (!key) throw new Error('no key for scope');
  const c = await sealJSON(key, note, `${rt.session.householdId}|${scope}|push`);
  return JSON.stringify({ k: scope, c });
}

/** Immediate notification to other members (e.g. "Hila is shopping"). Best-effort. */
export async function notifyMembers(rt: Runtime, members: string[], note: NotePayload): Promise<void> {
  if (!rt.relay || !members.length) return;
  try {
    const payload = await sealNote(rt, note);
    await api(rt.session, 'notify', { method: 'POST', body: JSON.stringify({ members, payload, topic: note.tag }) });
  } catch {
    /* offline — fine */
  }
}

export async function updateBadge(count: number, enabled: boolean): Promise<void> {
  const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (!enabled || count === 0) await nav.clearAppBadge?.();
    else await nav.setAppBadge?.(count);
  } catch {
    /* unsupported */
  }
}
