import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { Hub } from '../src/core/hub';
import { Store } from '../src/core/store';
import { SyncClient } from '../src/core/sync';
import { authToken, claimInvite, keyring, loadSession, readableScopes, saveSession, sessionFromInvite, type Session } from '../src/core/session';
import { FilePersistence } from './persistence';

/** Where this device keeps its keys and its copy: only on this computer, readable only by you. */
export const dataPath = () => process.env.GILA_HUB_DATA ?? join(homedir(), '.gila-hub', 'claude-device.json');

export interface Device {
  session: Session;
  store: Store;
  hub: Hub;
  sync: SyncClient;
  persistence: FilePersistence;
}

/**
 * Join as one more device of mine, from an "Add my device" code made in the app
 * (Settings → Devices). The invite carries the household key and my personal key, so this
 * device reads what my phone reads: ours, and my private things. Never my person's private ones.
 * A read-only code (the app's "Read only") makes it a reader: it says so in the session it saves.
 */
export async function pair(relay: string, code: string): Promise<Session> {
  const apiBase = relay.replace(/\/$/, '');
  const inv = await claimInvite(apiBase, code);
  if (inv.kind !== 'device') throw new Error('That is a partner invite. Make an "Add my device" code instead, so this joins as you.');
  const p = FilePersistence.open(dataPath());
  await p.wipe();
  // The invite's relay is "same origin as the app"; here there's no app page, so name it.
  const session = { ...sessionFromInvite(inv), apiBase };
  await saveSession(p, session);
  return session;
}

/** Whether this device was paired read only, without opening it (what `tools/list` answers from). */
export async function pairedReadOnly(): Promise<boolean> {
  return !!(await loadSession(FilePersistence.open(dataPath())))?.readOnly;
}

/** Open this device's copy and start syncing it with the relay, as the app does. */
export async function open(): Promise<Device> {
  const persistence = FilePersistence.open(dataPath());
  const session = await loadSession(persistence);
  if (!session) throw new Error(`Not paired yet. Run: node mcp/dist/gila-mcp.mjs pair <relay-url> <code>`);
  const store = await Store.load(persistence, session.deviceId, readableScopes(session));
  // Paired with a read-only code: the store refuses every write, whatever asks for it.
  store.readOnly = !!session.readOnly;
  const hub = new Hub(store, session.memberId);
  const sync = new SyncClient(store, persistence, {
    apiBase: session.apiBase,
    householdId: session.householdId,
    token: await authToken(session),
    deviceId: session.deviceId,
    memberId: session.memberId,
    keyring: keyring(session),
    label: { name: `Claude on ${hostname().replace(/\.local$/, '')}`, kind: 'claude', ...(session.readOnly ? { readOnly: true as const } : {}) },
  });
  // Removed in the app (Settings → Devices): forget the keys and the copy, and stop.
  sync.onRemoved = () => {
    void persistence.wipe().then(() => {
      console.error('[gila-mcp] This device was removed in the app. Pair again to use it.');
      process.exit(2);
    });
  };
  await sync.start();
  return { session, store, hub, sync, persistence };
}

const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);

/** Everything the relay held has arrived (or we waited long enough: work from what's here). */
export const caughtUp = (d: Device, ms = 20_000) => within(d.sync.whenCaughtUp(), ms);

/** What was just written has reached the relay (or we waited long enough: it stays queued, and goes next time). */
export async function sent(d: Device, ms = 8_000): Promise<boolean> {
  await d.store.settled();
  const end = Date.now() + ms;
  while (d.store.outboxSize() > 0 && Date.now() < end) {
    d.sync.poke();
    await new Promise((r) => setTimeout(r, 150));
  }
  return d.store.outboxSize() === 0;
}
