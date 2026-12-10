import type { Hub } from '../core/hub';
import type { Item } from '../core/model';
import { enablePush, notifyMembers, type NotePayload, type Runtime } from './runtime';
import { faceOf, myName } from './labels';
import { told } from './activity';

/**
 * Should `to` hear about this request? Not me, never for "Only me" things, and not when they
 * turned request alerts off in Settings (Member.requestAlerts, read here by the sender).
 */
export function wantsRequestAlert(hub: Hub, item: Item, to: string | null | undefined): to is string {
  if (!to || to === hub.meId || hub.visibilityOf(item) === 'private') return false;
  return hub.member(to)?.requestAlerts !== false;
}

/**
 * May my partner hear that I'm on this folder (the "Guy is on Shopping" alert, and where I am
 * now)? Only for something I put in Ongoing there that they can see: an "Only me" thing, or
 * anything in a private folder, is mine alone, and so is my being on it.
 */
export function onItShared(hub: Hub, ongoing: Item[]): boolean {
  return ongoing.some((i) => i.ongoingBy === hub.meId && hub.visibilityOf(i) !== 'private');
}

/** Tell my partner about a request: asked, done, sent back (`more` says which, for how it's shown). */
export function notifyAbout(rt: Runtime, hub: Hub, item: Item, to: string | null | undefined, title: string, body: string, more: Partial<NotePayload> = {}): void {
  if (!wantsRequestAlert(hub, item, to)) return;
  // Said in its own words: not again as something I added or did (activity.ts).
  told(hub, item.id);
  void notifyMembers(rt, [to], { title, body, url: `/i/${item.id}`, tag: `req-${item.id}`, from: hub.meId, face: faceOf(hub.me()), ...more });
}

/** "Hila asks" + the task: my person asked me for something. */
export function notifyAsked(rt: Runtime, hub: Hub, item: Item, to: string | null | undefined): void {
  notifyAbout(rt, hub, item, to, `${myName(hub)} asks`, item.title, { kind: 'ask' });
}

/** After a tick: if it became a request waiting for an OK, ping the asker. */
export function afterTick(rt: Runtime, hub: Hub, id: string): string | null {
  const it = hub.item(id);
  if (!it) return null;
  if (it.submittedAt && it.submittedBy === hub.meId && it.requestedBy) {
    const asker = hub.member(it.requestedBy);
    notifyAbout(rt, hub, it, it.requestedBy, `${myName(hub)} did it`, `${it.title} · OK?`, { kind: 'did', ok: true });
    return `Sent to ${asker?.name ?? 'them'} for an OK`;
  }
  if (it.done && it.requestedBy && it.requestedBy !== hub.meId) {
    notifyAbout(rt, hub, it, it.requestedBy, `${myName(hub)} did it`, it.title, { kind: 'did' });
  }
  return null;
}

/** A reminder was just set: make sure it can reach this phone, and say so when it can't. */
export function setUpReminders(rt: Runtime, toast: (msg: string) => void): void {
  void enablePush(rt).then((s) => {
    if (s === 'install') toast('Add Gila Hub to your Home Screen to get notifications on iPhone.');
    else if (s === 'denied') toast('Notifications are blocked in your settings. They’ll show in the app instead.');
    else if (s === 'no-relay') toast('Notification set. It pops up while Gila Hub is open.');
  });
}
