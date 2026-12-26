/**
 * A notification's own buttons (Done, later, I'm on it, OK), without opening the app: the service worker loads our
 * data from this phone (IndexedDB), makes the change the way the app would (Hub.toggle,
 * Hub.snooze), saves it, sends it (a short sync), and puts the task's reminders on the relay
 * right (no more "again until done" for a done thing). Bundled into the worker as
 * `self.GilaAct` (vite.config.ts); used only when no window of the app is open to do it.
 */
import { Hub } from '../core/hub';
import { IdbPersistence } from '../core/db';
import { authToken, keyring, loadSession, readableScopes } from '../core/session';
import { Store } from '../core/store';
import { SyncClient } from '../core/sync';
import { afterTick } from '../app/notify';
import { Activity } from '../app/activity';
import { ReminderSync } from '../app/reminders';
import type { Runtime } from '../app/runtime';
import { takeMail, type FromMail } from '../app/mail';
import { applyPrefs, type Prefs } from '../app/prefs';
import { prefsId } from '../core/keys';

/**
 * done   tick it off (as the app would: a thing I was asked for goes to its asker)
 * ok     the asker's OK on a thing done for them: the same tick, from the other side
 * later  put it off (Hub.later: an hour on, its next time, or tomorrow)
 * onit   I'm on it (Ongoing): my person sees it
 */
type Act = 'done' | 'ok' | 'later' | 'onit';

/** Returns the thing's title and what to say back ("Done", "In an hour"), or null when there was nothing there. */
export async function act(kind: Act, itemId: string, opts: { send?: boolean; factory?: IDBFactory } = {}): Promise<{ title: string; did: boolean; said: string } | null> {
  const persistence = await IdbPersistence.open(opts.factory);
  const session = await loadSession(persistence);
  if (!session) return null;
  const store = await Store.load(persistence, session.deviceId, readableScopes(session));
  const hub = new Hub(store, session.memberId);
  const item = hub.item(itemId);
  if (!item) return null;
  let did = false;
  let said = '';
  const rt: Runtime = { persistence, session, store, hub, sync: null, relay: true, ensureSync: async () => {}, onRelay: () => () => {} };
  // What I tick off here, my person hears of, as from the app (said below, once it's sent).
  const activity = new Activity(rt).start();
  if ((kind === 'done' || kind === 'ok') && !item.done && hub.canEdit(item)) {
    hub.toggle(itemId);
    did = true;
    said = kind === 'ok' ? 'OK’d' : 'Done';
  } else if (kind === 'later') {
    const how = hub.laterKind(item);
    hub.later(itemId);
    did = true;
    said = how === 'hour' ? 'In an hour' : how === 'skip' ? 'Skipped this time' : 'Moved to tomorrow';
  } else if (kind === 'onit' && !item.done && !item.ongoingAt) {
    hub.setOngoing(itemId, true);
    did = !!hub.item(itemId)?.ongoingAt;
    said = 'On it';
  }
  activity.stop();
  await store.settled();
  if (!did || opts.send === false) {
    activity.clear();
    return { title: item.title, did, said };
  }

  // Send it now, if the relay is there; if not, the app sends it next time it opens.
  try {
    const sync = new SyncClient(store, persistence, {
      apiBase: session.apiBase,
      householdId: session.householdId,
      token: await authToken(session),
      deviceId: session.deviceId,
      memberId: session.memberId,
      keyring: keyring(session),
    });
    rt.sync = sync;
    await sync.start();
    await until(() => store.outboxSize() === 0, 8000);
    // Done something they asked for: they hear about it, as from the app.
    if (kind === 'done' || kind === 'ok') afterTick(rt, hub, itemId);
    await activity.flush();
    await new ReminderSync(rt).run();
    sync.stop();
  } catch {
    /* offline: it waits in the outbox */
  }
  return { title: item.title, did, said };
}

/**
 * "There's mail": what we sent the WhatsApp contact, added here without the app, with its
 * reminders. Returns what was added (nothing: another device was quicker).
 */
export async function mail(): Promise<FromMail[]> {
  const persistence = await IdbPersistence.open();
  const session = await loadSession(persistence);
  if (!session) return [];
  const store = await Store.load(persistence, session.deviceId, readableScopes(session));
  const hub = new Hub(store, session.memberId);
  const sync = new SyncClient(store, persistence, {
    apiBase: session.apiBase,
    householdId: session.householdId,
    token: await authToken(session),
    deviceId: session.deviceId,
    memberId: session.memberId,
    keyring: keyring(session),
  });
  const rt: Runtime = { persistence, session, store, hub, sync, relay: true, ensureSync: async () => {}, onRelay: () => () => {} };
  try {
    await sync.start();
    // It must know what's already here (the folders, the same thing added before) to add well.
    let ready = false;
    void sync.whenCaughtUp().then(() => (ready = true));
    await until(() => ready, 12_000);
    if (!ready) return [];
    // How I write days and which day my week starts on: from my own record (no localStorage here).
    const mine = store.get('settings', prefsId(session.memberId)) as Partial<Prefs> | undefined;
    if (mine) applyPrefs({ h24: mine.h24 ?? null, weekStart: mine.weekStart ?? null, lastList: mine.lastList ?? null });
    const added = await takeMail(rt);
    if (added.length) await new ReminderSync(rt).run();
    return added;
  } finally {
    sync.stop();
  }
}

function until(ok: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => (ok() || Date.now() - t0 > ms ? resolve() : setTimeout(tick, 120));
    tick();
  });
}
