/**
 * What we sent the hub's WhatsApp contact, added (docs/10-WHATSAPP.md). The relay keeps each
 * message sealed (core/mail.ts) until a device of ours takes it, reads it as New would, and says
 * it's in. Two devices may end up with the same one (the first went quiet): the things in it
 * carry ids made from the message's, so they're added once all the same.
 *
 * Whoever's device it is, a thing is added as from the one who wrote it: my person's shared
 * message, added by my phone, is theirs, and I hear of it as if they'd used the app.
 */
import { Hub } from '../core/hub';
import type { Item, List, Scope } from '../core/model';
import { makeBox, openLetter, type Box, type Letter, type SealedLetter } from '../core/mail';
import { api, keyring } from '../core/session';
import { readMessage } from '../smart/message';
import { activityNote, wantsActivityAlert } from './activity';
import { parsedDraft, splitSteps } from './compose';
import { notifyAsked } from './notify';
import { dayFirst, getPrefs, use24h, weekStart, workdays } from './prefs';
import { allowedVis, sharedHome, visFields } from './privacy';
import { notifyMembers, type Runtime } from './runtime';
import { hasTemplate, startFromTemplate, withTemplate } from './template';

export interface FromMail {
  id: string;
  title: string;
  /** The folder it went to, by name. */
  where: string;
  /** Who wrote it. */
  from: string;
  /** It's new (or back), not one that was there already. */
  fresh: boolean;
  /** It wasn't there before at all: undoing it is deleting it. */
  made: boolean;
}

const post = <T>(rt: Runtime, body: Record<string, unknown>) => api<T>(rt.session, 'mail', { method: 'POST', body: JSON.stringify({ member: rt.session.memberId, ...body }) });

/** Our box and mine, on the relay: made by the first device of ours that needs them. */
export async function ensureBoxes(rt: Runtime): Promise<void> {
  const { boxes } = await post<{ boxes: Box[] }>(rt, { step: 'boxes' });
  const keys = Object.entries(keyring(rt.session)) as Array<[Scope, string]>;
  const missing = keys.filter(([k]) => !boxes.some((b) => b.k === k));
  if (missing.length) await post(rt, { step: 'boxes', boxes: await Promise.all(missing.map(([k, key]) => makeBox(key, rt.session.householdId, k))) });
}

const busy = new WeakMap<Runtime, Promise<FromMail[]>>();

/** Take what waits and add it. One at a time; asked again meanwhile, it looks again after. */
export function takeMail(rt: Runtime): Promise<FromMail[]> {
  const next = (busy.get(rt) ?? Promise.resolve()).then(
    () => take(rt),
    () => take(rt),
  );
  busy.set(rt, next);
  return next;
}

async function take(rt: Runtime): Promise<FromMail[]> {
  const { letters, boxes } = await post<{ letters: SealedLetter[]; boxes: Box[] }>(rt, { step: 'take' });
  const added: FromMail[] = [];
  const got: string[] = [];
  for (const l of letters) {
    const box = boxes.find((b) => b.k === l.k);
    const key = keyring(rt.session)[l.k];
    if (!box || !key) continue;
    try {
      const letter = await openLetter(key, rt.session.householdId, box, l.c);
      const things = addLetter(rt, l, letter);
      if (!things) continue;
      added.push(...things);
      got.push(l.id);
    } catch (e) {
      console.warn('[gila] a message could not be added', (e as Error)?.name);
    }
  }
  if (!got.length) return added;
  // It's let go of on the relay only once what it became has reached it.
  await rt.store.settled();
  for (let i = 0; i < 100 && rt.store.outboxSize() > 0; i++) await new Promise((r) => setTimeout(r, 150));
  if (rt.store.outboxSize() === 0) await post(rt, { step: 'got', ids: got });
  return added;
}

/** Null: not for this device to add (my person's own folder or privacy): it's left for one of theirs. */
export function addLetter(rt: Runtime, l: SealedLetter, letter: Letter): FromMail[] | null {
  const hub = l.from === rt.session.memberId ? rt.hub : new Hub(rt.store, l.from);
  const shut = l.k !== 'h';
  const picked = l.folder ? hub.lists().find((f) => f.id === l.folder) : undefined;
  if (l.folder && !picked && l.from !== rt.session.memberId) return null;
  const out: FromMail[] = [];
  const asked: Item[] = [];
  let left = false;
  // Not this device's own doing, so its undo and its "I added" don't hear of it; who should is told below.
  rt.store.quiet(() =>
    rt.store.batch(() => {
      // Only theirs stays only theirs, even if the folder has since been opened to both.
      const base = picked && (!shut || picked.visibility === 'private') ? picked : shut ? ownHome(hub) : sharedHome(hub, getPrefs().lastList);
      if (!base) return;
      // What a folder's template makes "Only me" can be written only by a device of theirs.
      if (hub !== rt.hub && hub.treeIds(base.id).some((id) => hub.list(id)?.template?.visibility === 'private')) {
        left = true;
        return;
      }
      const things = readMessage(letter.text, {
        now: new Date(letter.at),
        // "@Hila" in something only for me asks nobody: it stays in the words.
        ...(shut ? {} : { members: hub.members().map((m) => ({ id: m.id, name: m.name })), meId: hub.meId }),
        lists: picked ? [] : hub.lists().map((f) => ({ id: f.id, name: f.name })),
        tags: hub.tags().map((t) => ({ id: t.id, name: t.name })),
        dayFirst: dayFirst(),
        weekStart: weekStart(),
        workdays: workdays(),
        h24: use24h(),
      });
      things.forEach((p, i) => {
        const id = `w${l.id}${i.toString(36).padStart(2, '0')}`;
        if (rt.store.record('item', id)) return;
        const sees = (f: List | undefined): f is List => !!f && (f.visibility === 'private') === shut;
        const named = p.listId ? hub.list(p.listId) : undefined;
        const into = sees(named) ? named : base;
        const { head, steps } = splitSteps(p.title);
        // A folder with folders in it: each thing where its kind lives (milk in Shopping → Groceries).
        const nearer = hub.list(hub.placeFor(head, into.id));
        const to = nearer && nearer.visibility === into.visibility ? nearer : into;
        const tpl = hasTemplate(to) ? to.template : null;
        const allowed = allowedVis(hub, to);
        const d = withTemplate(tpl, p, parsedDraft(p, { visibility: tpl?.visibility && allowed.includes(tpl.visibility) ? tpl.visibility : allowed[0] }));
        const own = [...(p.tagIds ?? []), ...(p.newTags ?? []).map((n) => hub.createTag(n)).filter((x): x is string => !!x), ...(tpl?.tags ?? []).filter((t) => !!hub.tag(t))];
        const asks = !shut && hub.isRequest(d.assignee);
        const res = hub.add(to.id, {
          id,
          title: head,
          due: d.due,
          dueTime: d.dueTime,
          repeat: d.repeat,
          remind: d.remind,
          nag: d.nag ?? null,
          assignee: shut ? null : d.assignee,
          urgent: d.urgent,
          ...visFields(hub, d.visibility),
          needsOk: !!d.needsOk && asks && !d.repeat,
          tags: own.length ? [...new Set([...own, ...hub.suggestTags(head, to.id).auto])] : undefined,
        });
        if (res.kind === 'added') {
          steps.forEach((title, n) => hub.addItem(to.id, { id: `${id}s${n}`, title, parentId: res.id }));
          if (tpl) startFromTemplate(hub, res.id, tpl);
        }
        const made = hub.item(res.id);
        if (!made) return;
        out.push({ id: res.id, title: made.title, where: hub.list(made.listId)?.name ?? '', from: l.from, fresh: res.kind !== 'exists', made: res.kind === 'added' });
        if (res.kind !== 'exists' && asks && made.requestedBy === hub.meId) asked.push(made);
      });
    }),
  );
  if (left) return null;
  tell({ ...rt, hub }, out, asked);
  return out;
}

/** My person hears of it as they would from the app: an ask in its own words, the rest as one note. */
function tell(rt: Runtime, out: FromMail[], asked: Item[]): void {
  const { hub } = rt;
  for (const it of asked) notifyAsked(rt, hub, it, it.assignee);
  const to = hub.partner()?.id;
  const rest = out
    .filter((x) => x.fresh && !asked.some((a) => a.id === x.id))
    .map((x) => hub.item(x.id))
    .filter((i): i is Item => !!i && wantsActivityAlert(hub, i, to));
  const note = activityNote(hub, 'added', rest);
  if (note && to) void notifyMembers(rt, [to], note);
}

/** Their own To-Do; without it (deleted), another folder only they see; without any, a new one. */
function ownHome(hub: Hub): List | undefined {
  const mine = hub.lists().filter((f) => f.visibility === 'private');
  return mine.find((f) => f.id === hub.personalFolderId()) ?? mine[0] ?? hub.list(hub.createList({ name: 'To-Do', visibility: 'private', icon: 'i:task' }));
}

// ---------------------------------------------------------------- the contact itself

export interface ContactState {
  on: boolean;
  number: string | null;
  phones: string[];
  trouble: { at: number; code: number } | null;
}

const ask = <T>(rt: Runtime, body: Record<string, unknown>) => api<T>(rt.session, 'whatsapp', { method: 'POST', body: JSON.stringify({ member: rt.session.memberId, ...body }) });

/** What the hub says of its contact and my phone; null when it can't be asked (or is from before it had one). */
export async function contactState(rt: Runtime): Promise<ContactState | null> {
  if (!rt.relay) return null;
  return ask<ContactState>(rt, { step: 'state' }).catch(() => null);
}

/** As many folders as WhatsApp's own list holds, with "Only me" (worker/chat.ts). */
export const MAX_OFFERED = 9;

/** What the contact is told: the folders I picked, by name, and how I write days. */
export function offerOf(hub: Hub): Record<string, unknown> {
  const lists = hub.lists();
  const folders = (getPrefs().whatsapp?.folders ?? []).map((id) => lists.find((l) => l.id === id)).filter((l): l is List => !!l);
  return {
    name: hub.me()?.name ?? '',
    folders: folders.slice(0, MAX_OFFERED).map((l) => ({ id: l.id, name: l.name, ...(l.visibility === 'private' ? { private: true } : {}) })),
    how: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, dayFirst: dayFirst(), weekStart: weekStart(), workdays: workdays(), h24: use24h() },
  };
}

const OFFERED = 'whatsappOffer';

/** Tell the contact, when it isn't what this device told it last. */
export async function sendOffer(rt: Runtime, always = false): Promise<void> {
  const offer = offerOf(rt.hub);
  const said = JSON.stringify(offer);
  if (!always && (await rt.persistence.getMeta<string>(OFFERED)) === said) return;
  await ask(rt, { step: 'offer', ...offer });
  await rt.persistence.commit({ meta: { [OFFERED]: said } });
}

/** A code to send it from my phone, with everything it needs from us in place first. */
export async function connectCode(rt: Runtime): Promise<string> {
  await ensureBoxes(rt);
  await sendOffer(rt, true);
  return (await ask<{ code: string }>(rt, { step: 'code' })).code;
}

export async function disconnect(rt: Runtime): Promise<void> {
  await ask(rt, { step: 'forget' });
  await rt.persistence.commit({ meta: { [OFFERED]: undefined } });
}
