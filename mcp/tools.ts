import type { Hub, ItemVisibility, NewItem, Undo } from '../src/core/hub';
import type { Item, List, ListView, RepeatRule, TaskTemplate, ThingColor, Visibility } from '../src/core/model';
import { storeAt } from '../src/core/replay';
import type { Session } from '../src/core/session';
import { addDays, today } from '../src/core/dates';
import { applyTemplate, startFromTemplate } from '../src/app/template';
import type { News } from './news';

/**
 * What Claude may do with the hub: read folders and tasks, and change them through the Hub, the
 * same methods the app's screens call, so every privacy rule, twin and log holds. Each change
 * keeps its Undo, and `undo` takes back the last one made here.
 */

type Json = Record<string, unknown>;
/** What a tool may need beyond the hub: the session (to read the log), and how to tell my person. */
export interface Ctx {
  session: Session;
  news?: News;
}
export interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  run(hub: Hub, args: Json, ctx?: Ctx): unknown;
  writes?: boolean;
}

const undos: Array<{ what: string; undo: Undo }> = [];
const keep = (what: string, undo: Undo) => undos.push({ what, undo });

/**
 * Claude's undos are signed apart from its edits (its device id and "-u"): a run of Claude's
 * changes (Hub.lastRun, Settings → Devices) is what it did, never its taking back.
 */
export const undoNode = (hub: Hub) => `${hub.store.deviceId}-u`;
const asUndo = <R>(hub: Hub, fn: () => R): R => hub.store.batch(() => hub.store.clock.as(undoNode(hub), fn));

// ---------- reading ----------

const name = (hub: Hub, id: string | null | undefined) => (id ? (hub.member(id)?.name ?? id) : null);

function who(hub: Hub, a: Item['assignee'] | undefined): string | null {
  if (!a) return null;
  if (a === 'both' || a === 'turns') return a;
  return name(hub, a);
}

function tagNames(hub: Hub, item: Item): string[] {
  return hub.tagsOf(item).map((t) => hub.tag(t)?.name ?? hub.builtinTag(t)?.name ?? t);
}

function folderPath(hub: Hub, listId: string): string {
  // listPath is the folders above it; the folder itself goes last.
  return [...hub.listPath(listId), hub.list(listId)].map((l) => l?.name ?? '?').join(' / ');
}

/** My Highlights (the ☆ on a task or a folder): my own preferences, kept in my personal scope (app/userPrefs.ts). */
const prefsId = (hub: Hub) => `prefs:${hub.meId}`;
function starred(hub: Hub): string[] {
  const q = (hub.store.get('settings', prefsId(hub)) as { quick?: string[] } | undefined)?.quick;
  return Array.isArray(q) ? q : [];
}
function setStarred(hub: Hub, ids: string[]): void {
  if (!hub.store.record('settings', prefsId(hub))) hub.store.init('settings', prefsId(hub), `p:${hub.meId}`);
  hub.store.mutate('settings', prefsId(hub), { quick: ids } as never);
}

/** A task as Claude reads it: plain names, nothing left unset. */
function taskOut(hub: Hub, it: Item, full = false): Json {
  const out: Json = {
    id: it.id,
    title: it.title,
    folder: folderPath(hub, it.listId),
    folder_id: it.listId,
    ...(it.parentId ? { parent_id: it.parentId, parent: hub.item(it.parentId)?.title } : {}),
    done: it.done,
    ...(it.due ? { due: it.due } : {}),
    ...(it.dueTime ? { due_time: it.dueTime } : {}),
    ...(it.remind != null ? { remind_minutes_before: it.remind } : {}),
    ...(it.repeat ? { repeat: it.repeat } : {}),
    ...(it.nag ? { notify_again: it.nag } : {}),
    ...(it.color ? { color: it.color } : {}),
    ...(it.assignee === 'turns' && it.turn ? { whose_turn: name(hub, it.turn) } : {}),
    ...(it.sentBackAt ? { sent_back_by: name(hub, it.sentBackBy) } : {}),
    ...(hub.copies(it).length ? { also_in: hub.copies(it).map((c) => folderPath(hub, c.listId)) } : {}),
    ...(it.paused ? { paused: true } : {}),
    ...(it.urgent ? { urgent: true } : {}),
    ...(starred(hub).includes(it.id) ? { starred: true } : {}),
    ...(it.assignee ? { assignee: who(hub, it.assignee) } : {}),
    ...(it.needsOk ? { needs_ok_from: name(hub, it.requestedBy) } : {}),
    ...(it.submittedAt ? { waiting_for_ok: true } : {}),
    visibility: hub.visibilityOf(it),
    ...(hub.ownerOf(it) ? { owner: name(hub, hub.ownerOf(it)) } : {}),
    ...(it.stock != null ? { stock: it.stock, buy_at: it.stockAddAt ?? 1 } : {}),
    ...(it.ongoingAt ? { ongoing_since: new Date(it.ongoingAt).toISOString(), ongoing_by: name(hub, it.ongoingBy) } : {}),
    ...(tagNames(hub, it).length ? { tags: tagNames(hub, it) } : {}),
    ...(it.notes ? { notes: it.notes } : {}),
    ...(it.done && it.doneAt ? { done_at: new Date(it.doneAt).toISOString(), done_by: name(hub, it.doneBy) } : {}),
    ...(it.lastDoneAt ? { last_done_at: new Date(it.lastDoneAt).toISOString(), last_done_by: name(hub, it.lastDoneBy) } : {}),
    ...(it.createdAt ? { created_at: new Date(it.createdAt).toISOString(), created_by: name(hub, it.createdBy) } : {}),
  };
  if (full) {
    out.subtasks = hub.childrenOf(it.id).filter((c) => !c.archived).map((c) => taskOut(hub, c));
    out.history = hub
      .logsFor(it.id)
      .slice(-20)
      .map((l) => ({ id: l.id, kind: l.kind, at: new Date(l.at).toISOString(), by: name(hub, l.by), ...(l.thankedBy ? { thanked: true } : {}) }));
  }
  return out;
}

function folderOut(hub: Hub, l: List): Json {
  const items = hub.store.all('item').filter((i) => i.listId === l.id && !i.archived);
  return {
    id: l.id,
    name: l.name,
    path: folderPath(hub, l.id),
    ...(l.parentId && hub.list(l.parentId) ? { parent_id: l.parentId } : {}),
    visibility: l.visibility,
    ...(l.owner ? { owner: name(hub, l.owner) } : {}),
    ...(l.personal ? { personal_todo: true } : {}),
    ...(l.shopRoot ? { shopping: true } : {}),
    ...(l.description ? { description: l.description } : {}),
    ...(starred(hub).includes(l.id) ? { starred: true } : {}),
    ...(l.template ? { template: l.template } : {}),
    ...(l.shows?.length ? { shows_tasks_from: l.shows.map((id) => hub.list(id)?.name ?? id) } : {}),
    open_tasks: items.filter((i) => !i.done).length,
    done_tasks: items.filter((i) => i.done).length,
  };
}

const live = (hub: Hub, it: Item) => !it.archived && hub.isLive(it.listId);

function mustItem(hub: Hub, id: unknown): Item {
  const it = hub.item(String(id ?? ''));
  if (!it) throw new Error(`No task with id ${String(id)}. Find it with list_tasks.`);
  return it;
}
function mustList(hub: Hub, id: unknown): List {
  const l = hub.list(String(id ?? ''));
  if (!l) throw new Error(`No folder with id ${String(id)}. Find it with list_folders.`);
  return l;
}

// ---------- the words Claude uses → the Hub's ----------

/** 'me' | 'partner' | 'both' | 'turns' | a name | a member id | null. */
function assigneeOf(hub: Hub, v: unknown): Item['assignee'] {
  if (v === null || v === undefined || v === '' || v === 'nobody') return null;
  const s = String(v);
  if (s === 'both' || s === 'turns') return s;
  if (s === 'me') return hub.meId;
  if (s === 'partner') {
    const p = hub.partner();
    if (!p) throw new Error('There is no partner in this household yet.');
    return p.id;
  }
  const m = hub.members().find((x) => x.id === s || x.name.toLowerCase() === s.toLowerCase());
  if (!m) throw new Error(`No one called ${s}. Members: ${hub.members().map((x) => x.name).join(', ')}.`);
  return m.id;
}

const VIS: ItemVisibility[] = ['ours', 'mine', 'private'];

/** A template's "who sees it" as a new task's: "theirs" is Mine, my person's. */
function tplVis(hub: Hub, v: NonNullable<TaskTemplate['visibility']>): Pick<NewItem, 'visibility' | 'owner'> {
  if (v === 'theirs') return hub.partner() ? { visibility: 'mine', owner: hub.partner()!.id } : {};
  return { visibility: v };
}
function visOf(v: unknown): ItemVisibility | undefined {
  if (v === undefined) return undefined;
  if (!VIS.includes(v as ItemVisibility)) throw new Error(`visibility is one of ${VIS.join(', ')}`);
  return v as ItemVisibility;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
function dateOf(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!DATE.test(String(v))) throw new Error('Dates are YYYY-MM-DD (local).');
  return String(v);
}
function timeOf(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!TIME.test(String(v))) throw new Error('Times are HH:mm, 24-hour (local).');
  return String(v);
}

function remindOf(v: unknown): number | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  if (!Number.isInteger(v) || (v as number) < 0) throw new Error('remind_minutes_before is a whole number of minutes, 0 or more.');
  return v as number;
}

/** Tag names → tag ids, making a tag that isn't there yet. */
function tagIds(hub: Hub, v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new Error('tags is a list of names');
  return v.map((n) => {
    const s = String(n).trim();
    const have = hub.tags().find((t) => t.id === s || t.name.toLowerCase() === s.toLowerCase());
    return have?.id ?? hub.createTag(s) ?? s;
  });
}

/** A repeat rule exactly as the app reads it; anything else is refused before it's written. */
function repeatOf(v: unknown): RepeatRule | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const r = v as Record<string, unknown>;
  const int = (x: unknown, lo: number, hi: number) => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;
  const days = (x: unknown, ok: (d: unknown) => boolean) => Array.isArray(x) && x.length > 0 && x.every(ok);
  if (r?.type === 'interval' && int(r.every, 1, 999) && ['day', 'week', 'month', 'year'].includes(r.unit as string) && ['done', 'schedule'].includes(r.from as string))
    return { type: 'interval', every: r.every as number, unit: r.unit as 'day', from: r.from as 'done' };
  if (r?.type === 'weekdays' && days(r.days, (d) => int(d, 0, 6)) && (r.every === undefined || int(r.every, 1, 52)))
    return { type: 'weekdays', days: [...new Set(r.days as number[])].sort(), ...(r.every ? { every: r.every as number } : {}) };
  if (r?.type === 'monthdays' && days(r.days, (d) => d === -1 || int(d, 1, 31))) return { type: 'monthdays', days: [...new Set(r.days as number[])].sort((a, b) => a - b) };
  throw new Error('That repeat isn’t one the app knows. ' + repeatSchema.description);
}

/**
 * "Notify again until done": a rhythm for the notification only (the task doesn't repeat). The
 * repeat shapes, or every so many minutes; the app keeps minutes as "every day" plus `mins`, so an
 * older phone still nags, only more slowly.
 */
function nagOf(v: unknown): RepeatRule | null | undefined {
  if (v === undefined || v === null) return v as null | undefined;
  const r = v as Record<string, unknown>;
  if (r?.type === 'interval' && r.mins !== undefined) {
    if (!Number.isInteger(r.mins) || (r.mins as number) < 5 || (r.mins as number) >= 1440) throw new Error('notify_again mins is a whole number from 5 to 1439.');
    return { type: 'interval', every: 1, unit: 'day', from: 'schedule', mins: r.mins as number };
  }
  if (r?.type === 'interval' && r.from === undefined) return repeatOf({ ...r, from: 'schedule' });
  return repeatOf(v);
}

const repeatSchema = {
  description:
    'How it repeats. {type:"interval", every:N, unit:"day"|"week"|"month"|"year", from:"done"|"schedule"} ("done" counts from when it was last done), {type:"weekdays", days:[0-6 with 0=Sunday], every?:N weeks}, or {type:"monthdays", days:[1-31, or -1 for the last day]}. null stops it repeating.',
  type: ['object', 'null'],
};

const dateProps = {
  due: { type: ['string', 'null'], description: 'Due day, YYYY-MM-DD, local. null clears it.' },
  due_time: { type: ['string', 'null'], description: 'Time of day, HH:mm (24h). null clears it.' },
  remind_minutes_before: { type: ['number', 'null'], description: 'Remind this many minutes before (0 = at the time). null: no reminder. Needs a due day.' },
  repeat: repeatSchema,
  notify_again: {
    type: ['object', 'null'],
    description:
      'Notify again until it is done, on this rhythm: the notification repeats, the task does not (ticking it ends it). Needs a reminder (remind_minutes_before). Shapes as repeat: {type:"weekdays", days:[1,3,4]} for Mon/Wed/Thu, {type:"interval", every:2, unit:"day"}, {type:"monthdays", days:[1,15]}, or {type:"interval", mins:30} for every 30 minutes. null stops it.',
  },
  urgent: { type: 'boolean' },
  notes: { type: ['string', 'null'] },
  assignee: { type: ['string', 'null'], description: '"me", "partner", "both", "turns", a member\'s name, or null for nobody in particular.' },
  needs_ok: { type: 'boolean', description: 'A request: when the one it is for ticks it, it waits for my OK.' },
};

// ---------- the tools ----------

export const TOOLS: Tool[] = [
  {
    name: 'household',
    description: "Who is in this household, which of them Claude is acting as, and today's date. Call first.",
    inputSchema: { type: 'object', properties: {} },
    run: (hub, _a, ctx) => ({
      acting_as: hub.me()?.name ?? hub.meId,
      members: hub.members().map((m) => ({ id: m.id, name: m.name, you: m.id === hub.meId })),
      today: new Date().toLocaleDateString('sv'),
      now: new Date().toString(),
      ...(ctx?.session.readOnly ? { read_only: true } : {}),
      note: ctx?.session.readOnly
        ? "Read only: Claude sees shared things and this member's private things (never the partner's), and can change nothing."
        : "Claude sees shared things and the acting member's private things, never the partner's private things.",
    }),
  },
  {
    name: 'list_folders',
    description: 'Every folder (nested folders carry parent_id and a path), with counts of open and done tasks.',
    inputSchema: { type: 'object', properties: { include_archived: { type: 'boolean' } } },
    run: (hub, a) =>
      hub
        .store.all('list')
        .filter((l) => !l.deleted && (a.include_archived || !l.archived))
        .sort((x, y) => (x.order < y.order ? -1 : 1))
        .map((l) => folderOut(hub, l)),
  },
  {
    name: 'list_tasks',
    description:
      'Tasks, filtered. By default open tasks in every folder (subtasks included, each with its parent). Use for overviews: what is overdue, due this week, whose plate is full, what has sat untouched.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: { type: 'string', description: 'Only this folder and the folders inside it.' },
        status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Default open. "done" means ticked and not yet cleared away.' },
        due_before: { type: 'string', description: 'Only tasks due on or before this day (YYYY-MM-DD).' },
        due_after: { type: 'string', description: 'Only tasks due on or after this day.' },
        undated: { type: 'boolean', description: 'Only tasks with no due day.' },
        assignee: { type: 'string', description: '"me", "partner", "both", or a name.' },
        urgent: { type: 'boolean' },
        tag: { type: 'string', description: 'Only tasks with this tag (name or id).' },
        ongoing: { type: 'boolean', description: 'Only tasks in Ongoing.' },
        requests: { type: 'string', enum: ['asked_by_me', 'asked_of_me', 'waiting_for_my_ok'], description: 'Asks between us: what I asked my person for, what they asked of me, or what they did that waits for my OK.' },
        starred: { type: 'boolean', description: 'Only my Highlights.' },
        include_cleared: { type: 'boolean', description: 'With status done or all: also tasks cleared away after being done (the history).' },
        query: { type: 'string', description: 'Words in the title or notes (forgiving of typos).' },
        top_level_only: { type: 'boolean' },
        limit: { type: 'number', description: 'Default 300.' },
      },
    },
    run: (hub, a) => {
      const folders = a.folder_id ? new Set(hub.treeIds(mustList(hub, a.folder_id).id)) : null;
      const status = (a.status as string) ?? 'open';
      const who = a.assignee !== undefined ? assigneeOf(hub, a.assignee) : undefined;
      let items = a.query ? hub.search(String(a.query), 500) : hub.store.all('item');
      const tag = a.tag ? (hub.tags().find((t) => t.id === a.tag || t.name.toLowerCase() === String(a.tag).toLowerCase())?.id ?? String(a.tag)) : null;
      const stars = new Set(starred(hub));
      const me = hub.meId;
      const asks: Record<string, (it: Item) => boolean> = {
        asked_by_me: (it) => it.requestedBy === me && !!it.assignee && it.assignee !== me,
        asked_of_me: (it) => it.assignee === me && !!it.requestedBy && it.requestedBy !== me,
        waiting_for_my_ok: (it) => it.requestedBy === me && !!it.submittedAt && !it.done,
      };
      items = items.filter(
        (it) =>
          (a.include_cleared ? !it.deleted && hub.isLive(it.listId) : live(hub, it)) &&
          (!tag || hub.tagsOf(it).includes(tag)) &&
          (a.ongoing === undefined || !!it.ongoingAt === a.ongoing) &&
          (!a.requests || (asks[String(a.requests)]?.(it) ?? false)) &&
          (a.starred === undefined || stars.has(it.id) === a.starred) &&
          (!folders || folders.has(it.listId)) &&
          (status === 'all' || (status === 'done') === it.done) &&
          (!a.due_before || (!!it.due && it.due <= String(a.due_before))) &&
          (!a.due_after || (!!it.due && it.due >= String(a.due_after))) &&
          (!a.undated || !it.due) &&
          (who === undefined || it.assignee === who) &&
          (a.urgent === undefined || !!it.urgent === a.urgent) &&
          (!a.top_level_only || !it.parentId),
      );
      if (!a.query) items = [...items].sort((x, y) => (x.due ?? '9999') .localeCompare(y.due ?? '9999') || (x.order < y.order ? -1 : 1));
      const limit = Number(a.limit ?? 300);
      return { count: items.length, tasks: items.slice(0, limit).map((it) => taskOut(hub, it)) };
    },
  },
  {
    name: 'get_task',
    description: 'One task in full: its subtasks and its history (done, skipped, bought…).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: (hub, a) => taskOut(hub, mustItem(hub, a.id), true),
  },
  {
    name: 'add_task',
    description: 'Add a task to a folder (or as a subtask under parent_id). Shows on both phones as soon as it syncs.',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: { type: 'string' },
        title: { type: 'string' },
        parent_id: { type: 'string', description: 'Make it a subtask of this task.' },
        visibility: { type: 'string', enum: VIS, description: '"ours" (default in a shared folder), "mine" (seen by both, mine), "private" (only me). A subtask takes its parent\'s.' },
        tags: { type: 'array', items: { type: 'string' } },
        color: { type: 'string', enum: ['lemon', 'pink', 'lilac', 'sky', 'mint', 'amber', 'peach', 'aqua', 'powder', 'gray', 'white'] },
        before_id: { type: 'string', description: 'Put it just before this sibling (default: a task goes first in its folder, a subtask last under its task).' },
        stock: { type: 'number', description: 'Keep it stocked: how many we have (then it is counted, never ticked).' },
        buy_at: { type: 'number' },
        ongoing: { type: 'boolean', description: 'Straight into Ongoing.' },
        starred: { type: 'boolean', description: 'Into my Highlights.' },
        use_template: { type: 'boolean', description: 'Start from the folder\'s task template, as the app does (default true): what you leave out comes from it, and its note and subtasks are added.' },
        ...dateProps,
      },
      required: ['folder_id', 'title'],
    },
    run: (hub, a, ctx) => {
      const list = mustList(hub, a.folder_id);
      if (a.parent_id && mustItem(hub, a.parent_id).listId !== list.id) throw new Error('parent_id must be a task in that folder.');
      if (a.before_id) mustItem(hub, a.before_id);
      // The folder's template, as New in the app uses it: what's said wins, the rest comes from it.
      const tpl = a.use_template !== false && list.template ? list.template : null;
      const given = (k: string) => a[k] !== undefined;
      const due = given('due') ? dateOf(a.due) ?? null : tpl?.dueIn != null ? addDays(today(), tpl.dueIn) : null;
      const remind = given('remind_minutes_before') ? remindOf(a.remind_minutes_before) ?? null : (tpl?.remind ?? null);
      const nag = given('notify_again') ? nagOf(a.notify_again) ?? null : (tpl?.nag ?? null);
      const repeat = given('repeat') ? repeatOf(a.repeat) ?? null : (tpl?.repeat ?? null);
      const assignee = given('assignee') ? assigneeOf(hub, a.assignee) : (tpl?.assignee ?? null);
      if (nag && (remind == null || !due)) throw new Error('notify_again needs a due day and a reminder (remind_minutes_before).');
      const asking = hub.isRequest(assignee);
      const tagList = given('tags') ? tagIds(hub, a.tags) : tpl?.tags?.length ? [...new Set([...tpl.tags.filter((t) => !!hub.tag(t)), ...hub.suggestTags(String(a.title), list.id).auto])] : undefined;
      const input: NewItem = {
        title: String(a.title),
        parentId: (a.parent_id as string) ?? null,
        notes: (a.notes as string) ?? null,
        due,
        dueTime: given('due_time') ? timeOf(a.due_time) ?? null : due && tpl?.dueTime ? tpl.dueTime : null,
        remind,
        nag: remind != null ? nag : null,
        repeat,
        urgent: !!a.urgent || !!tpl?.urgent,
        assignee,
        // Waiting for my OK is for an ask, and never for a repeating one (as the app has it).
        needsOk: !!(given('needs_ok') ? a.needs_ok : tpl?.needsOk) && asking && !repeat,
        ...(a.color ? { color: a.color as Item['color'] } : {}),
        ...(a.before_id ? { before: String(a.before_id) } : {}),
        ...(a.visibility ? { visibility: visOf(a.visibility) } : !a.parent_id && tpl?.visibility ? tplVis(hub, tpl.visibility) : {}),
        ...(tagList ? { tags: tagList } : {}),
      };
      const r = hub.add(list.id, input);
      const fresh = r.kind === 'added';
      const steps: Undo[] = [() => void (fresh ? hub.delete(r.id) : undefined)];
      if (fresh && tpl) startFromTemplate(hub, r.id, tpl);
      if (a.stock !== undefined) steps.push(hub.setStock(r.id, { stock: Number(a.stock), ...(a.buy_at !== undefined ? { stockAddAt: Number(a.buy_at) } : {}) }));
      if (a.ongoing) steps.push(hub.setOngoing(r.id, true));
      if (a.starred && !starred(hub).includes(r.id)) {
        const before = starred(hub);
        setStarred(hub, [...before, r.id]);
        steps.push(() => setStarred(hub, before));
      }
      keep(`add ${input.title}`, () => steps.reverse().forEach((u) => u()));
      if (fresh && asking) ctx?.news?.asked(r.id, assignee);
      return { result: r.kind, task: taskOut(hub, hub.item(r.id)!) };
    },
  },
  {
    name: 'update_task',
    description: 'Change a task: its title, notes, due day and time, reminder, notify again until done, repeat, urgency, colour, who it is for, tags. Leave out what stays.',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string' }, color: { type: ['string', 'null'], description: 'Its own colour (lemon, pink, lilac, sky, mint, amber, peach, aqua, powder, gray, white); null: as it comes.' }, tags: { type: 'array', items: { type: 'string' } }, paused: { type: 'boolean', description: 'Pause a repeating task (seasonal).' }, ...dateProps },
      required: ['id'],
    },
    run: (hub, a, ctx) => {
      const it = mustItem(hub, a.id);
      const f: Partial<Item> = {};
      if (a.title !== undefined) f.title = String(a.title);
      if (a.notes !== undefined) f.notes = (a.notes as string | null) || null;
      if (a.due !== undefined) f.due = dateOf(a.due);
      if (a.due_time !== undefined) f.dueTime = timeOf(a.due_time);
      if (a.remind_minutes_before !== undefined) f.remind = remindOf(a.remind_minutes_before);
      if (a.repeat !== undefined) f.repeat = repeatOf(a.repeat);
      if (a.notify_again !== undefined) f.nag = nagOf(a.notify_again);
      // Stopping the reminder stops its "again" too (as the app does); "again" alone needs one.
      if (f.remind === null) f.nag = null;
      const remindAfter = f.remind !== undefined ? f.remind : it.remind;
      const dueAfter = f.due !== undefined ? f.due : it.due;
      if (f.nag && (remindAfter == null || !dueAfter)) throw new Error('notify_again needs a due day and a reminder (remind_minutes_before).');
      if (a.urgent !== undefined) f.urgent = !!a.urgent;
      if (a.color !== undefined) f.color = (a.color as Item['color']) ?? null;
      const steps: Undo[] = [];
      if (Object.keys(f).length) steps.push(hub.updateItem(it.id, f));
      if (a.assignee !== undefined || a.needs_ok !== undefined) {
        const before = it.assignee ?? null;
        const ok = !!it.needsOk;
        const to = a.assignee !== undefined ? assigneeOf(hub, a.assignee) : before;
        hub.assign(it.id, to, { needsOk: (a.needs_ok !== undefined ? !!a.needs_ok : ok) && hub.isRequest(to) && !(f.repeat ?? it.repeat) });
        steps.push(() => hub.assign(it.id, before, { needsOk: ok }));
        // Newly asked of my person: they hear it, as from the app.
        if (to !== before) ctx?.news?.asked(it.id, to);
      }
      if (a.tags !== undefined) steps.push(hub.setTags(it.id, tagIds(hub, a.tags)!));
      if (a.paused !== undefined) steps.push(hub.setPaused(it.id, !!a.paused));
      keep(`update ${it.title}`, () => steps.reverse().forEach((u) => u()));
      return taskOut(hub, hub.item(it.id)!);
    },
  },
  {
    name: 'complete_task',
    description: 'Tick a task done (done:true) or open it again (done:false). A repeating task moves on to its next time.',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        done: { type: 'boolean', description: 'Default true.' },
        on_date: { type: 'string', description: 'A repeating task: done on this day (YYYY-MM-DD; yesterday, say), counted from then.' },
        with_subtasks: { type: 'boolean', description: 'Tick its open subtasks too.' },
      },
      required: ['id'],
    },
    run: (hub, a, ctx) => {
      const it = mustItem(hub, a.id);
      if (a.on_date !== undefined) {
        if (!it.repeat) throw new Error('on_date is for a repeating task.');
        keep(`done ${it.title}`, hub.completeRepeating(it.id, dateOf(a.on_date)!));
        ctx?.news?.ticked(it.id);
        return { note: 'Done for that day; it moved on to its next time.', task: taskOut(hub, hub.item(it.id)!) };
      }
      if (it.stock != null) throw new Error('A kept-stocked thing is never ticked: it is counted. Use set_stock.');
      const want = a.done ?? true;
      if (!it.repeat && it.done === want) return { unchanged: true, task: taskOut(hub, it) };
      if (it.repeat && !want) throw new Error('A repeating task is never left ticked: it already moved on to its next time.');
      const kind = hub.tickKind(it);
      keep(`tick ${it.title}`, hub.toggle(it.id, { withChildren: !!a.with_subtasks }));
      if (want) ctx?.news?.ticked(it.id);
      const said: Record<string, string> = {
        submit: 'Marked as done; it waits for the OK of whoever asked.',
        confirm: 'OK given: it counts as done.',
        'take-back': 'Taken back: it was waiting for an OK.',
        roll: 'Done this time; it moved on to its next time.',
      };
      return { ...(said[kind] ? { note: said[kind] } : {}), task: taskOut(hub, hub.item(it.id)!) };
    },
  },
  {
    name: 'move_task',
    description: 'Move a task to another folder, and/or under another task (parent_id), or out to the top of its folder (parent_id: null).',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        folder_id: { type: 'string' },
        parent_id: { type: ['string', 'null'] },
        apply_template: { type: 'boolean', description: 'Moving into a folder with a task template: give it what the template sets (the app asks this on a move).' },
      },
      required: ['id'],
    },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      const from = { listId: it.listId, parentId: it.parentId };
      if (a.folder_id) mustList(hub, a.folder_id);
      const parent = a.parent_id ? mustItem(hub, a.parent_id) : null;
      hub.move(it.id, { listId: (a.folder_id as string) ?? parent?.listId ?? it.listId, ...(a.parent_id !== undefined ? { parentId: (a.parent_id as string) ?? null } : {}) });
      const tplUndo = a.apply_template && a.folder_id ? applyTemplate(hub, it.id, String(a.folder_id)) : null;
      keep(`move ${it.title}`, () => {
        tplUndo?.();
        hub.move(it.id, from);
      });
      return taskOut(hub, hub.item(it.id)!);
    },
  },
  {
    name: 'delete_task',
    description: 'Delete a task and its subtasks. Undoable with undo.',
    writes: true,
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      keep(`delete ${it.title}`, hub.delete(it.id));
      return { deleted: it.title };
    },
  },
  {
    name: 'set_task_privacy',
    description: '"ours" (shared), "mine" (both see it, it is mine), or "private" (only me; my partner\'s devices stop seeing it).',
    writes: true,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, visibility: { type: 'string', enum: VIS } }, required: ['id', 'visibility'] },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      if (!hub.canSetPrivacy(it)) throw new Error('Its privacy comes from its folder or a task above it; change that instead.');
      const before = hub.visibilityOf(it);
      hub.setItemVisibility(it.id, visOf(a.visibility)!);
      keep(`privacy ${it.title}`, () => hub.setItemVisibility(it.id, before));
      return taskOut(hub, hub.item(it.id)!);
    },
  },
  {
    name: 'create_folder',
    description: 'Make a folder, optionally inside another.',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        parent_id: { type: 'string' },
        visibility: { type: 'string', enum: ['shared', 'visible', 'private'], description: 'shared = ours (default); visible = mine, both see it; private = only me.' },
        description: { type: 'string' },
      },
      required: ['name'],
    },
    run: (hub, a) => {
      if (a.parent_id) mustList(hub, a.parent_id);
      const id = hub.createList({ name: String(a.name), parentId: (a.parent_id as string) ?? null, visibility: (a.visibility as Visibility) ?? 'shared', description: (a.description as string) ?? null });
      keep(`folder ${String(a.name)}`, () => void hub.deleteList(id));
      return folderOut(hub, hub.list(id)!);
    },
  },
  ...MORE(),
  {
    name: 'my_runs',
    description: 'My runs of changes that still stand, newest first (a run ends at a pause of 30 minutes or more): when, and what each touched. For undo_last_run.',
    inputSchema: { type: 'object', properties: {} },
    run: (hub) =>
      hub.runs([hub.store.deviceId]).map((r, i) => ({ run: i + 1, from: new Date(r.from).toString(), to: new Date(r.to).toString(), things: r.names.map((x) => x.name) })),
  },
  {
    name: 'undo_last_run',
    description:
      'Take back everything Claude changed in its last run, all at once: what it made goes, what it deleted is back, what it changed is as it was. Edits people made since are kept. runs: 2 or more takes back that many runs (see my_runs), everything since the earliest. Use when a batch of changes went wrong.',
    writes: true,
    inputSchema: { type: 'object', properties: { runs: { type: 'number', description: 'How many runs back (default 1: the last).' } } },
    run: async (hub, a, ctx) => {
      const all = hub.runs([hub.store.deviceId]);
      const k = Math.max(1, Math.min(all.length, Number(a.runs ?? 1)));
      const run = all.length ? hub.runSince([hub.store.deviceId], all[k - 1].from) : null;
      if (!run || !ctx) return { undone: 0, note: 'Nothing of mine to take back.' };
      const past = await storeAt(ctx.session, run.from - 1);
      const { n, undo } = asUndo(hub, () => hub.revertRun(past, run, [hub.store.deviceId]));
      // The single undos from before are about a state that's gone now: only this one is left to undo.
      undos.length = 0;
      keep('take back my last run', undo);
      return { undone: n, things: run.names.map((x) => x.name), since: new Date(run.from).toISOString() };
    },
  },
  {
    name: 'undo',
    description: 'Take back the last change Claude made in this conversation (repeat to go further back).',
    writes: true,
    inputSchema: { type: 'object', properties: {} },
    run: (hub) => {
      const last = undos.pop();
      if (!last) return { undone: null, note: 'Nothing of mine left to undo.' };
      asUndo(hub, last.undo);
      return { undone: last.what };
    },
  },
];

/**
 * What a connection may use. A read-only one (paired with a read-only code) gets only the tools
 * that look; `my_runs` goes too, as a reader never has a run of changes.
 */
export const toolsFor = (readOnly: boolean): Tool[] => (readOnly ? TOOLS.filter((t) => !t.writes && t.name !== 'my_runs') : TOOLS);

// ---------- everything else a person does with tasks and folders ----------

function MORE(): Tool[] {
  // Inside, not beside: TOOLS (above) calls this while the module is still loading.
  const colorProp = { type: 'string', enum: ['lemon', 'pink', 'lilac', 'sky', 'mint', 'amber', 'peach', 'aqua', 'powder', 'gray', 'white'] };
  return [
    {
      name: 'update_folder',
      description: 'Change a folder: name, description, colour, icon (an emoji), archived, who sees it, where it sits (parent_id, or null for the top), its place among its neighbours (before_id), how it is looked at.',
      writes: true,
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: ['string', 'null'] },
          color: colorProp,
          icon: { type: 'string' },
          archived: { type: 'boolean' },
          visibility: { type: 'string', enum: ['shared', 'visible', 'private'] },
          owner: { type: 'string', description: 'For "visible": whose it is ("me", "partner" or a name).' },
          parent_id: { type: ['string', 'null'] },
          before_id: { type: ['string', 'null'], description: 'Put it just before this folder (null: last).' },
          view: { type: 'string', enum: ['list', 'cards', 'tags'] },
        },
        required: ['id'],
      },
      run: (hub, a) => {
        const l = mustList(hub, a.id);
        const was = { ...l, view: hub.me()?.views?.[l.id] };
        // Every check before any write: a refused change leaves nothing half done.
        if (a.parent_id) {
          mustList(hub, a.parent_id);
          if (a.parent_id === l.id || hub.isWithin(String(a.parent_id), l.id)) throw new Error('A folder can’t go inside itself or its own insides.');
        }
        if (a.before_id) mustList(hub, a.before_id);
        if (a.owner !== undefined && a.visibility !== 'visible' && l.visibility !== 'visible') throw new Error('owner is for a "visible" folder (mine, both see it).');
        const fields: Partial<List> = {};
        if (a.name !== undefined) fields.name = String(a.name);
        if (a.description !== undefined) fields.description = (a.description as string | null) || null;
        if (a.color !== undefined) fields.color = a.color as ThingColor;
        if (a.icon !== undefined) fields.icon = String(a.icon);
        if (a.archived !== undefined) fields.archived = !!a.archived;
        hub.store.batch(() => {
          if (Object.keys(fields).length) hub.updateList(l.id, fields as never);
          if (a.visibility !== undefined || a.owner !== undefined) hub.setListVisibility(l.id, ((a.visibility as Visibility) ?? l.visibility), a.owner !== undefined ? assigneeOf(hub, a.owner) : undefined);
          if (a.parent_id !== undefined) hub.setListParent(l.id, (a.parent_id as string) ?? null);
          if (a.before_id !== undefined) hub.moveList(l.id, (a.before_id as string) ?? null);
          if (a.view !== undefined) hub.setListView(l.id, a.view as ListView);
        });
        keep(`folder ${l.name}`, () =>
          hub.store.batch(() => {
            // Only what this change set: a field my person changed meanwhile is theirs.
            const back = Object.fromEntries(Object.keys(fields).map((k) => [k, (was as Record<string, unknown>)[k] ?? null]));
            if (Object.keys(back).length) hub.updateList(l.id, back as never);
            if (a.visibility !== undefined || a.owner !== undefined) hub.setListVisibility(l.id, was.visibility, was.owner);
            if (a.parent_id !== undefined) hub.setListParent(l.id, was.parentId ?? null);
            if (a.before_id !== undefined) hub.store.mutate('list', l.id, { order: was.order });
            if (a.view !== undefined) hub.upsertMember(hub.meId, { views: { ...(hub.me()?.views ?? {}), [l.id]: was.view as ListView } });
          }),
        );
        return folderOut(hub, hub.list(l.id)!);
      },
    },
    {
      name: 'delete_folder',
      description: 'Delete a folder and the tasks in it. Undoable.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (hub, a) => {
        const l = mustList(hub, a.id);
        if (l.personal) throw new Error('This is a private To-Do the app keeps for its person; it can’t be deleted.');
        keep(`delete folder ${l.name}`, hub.deleteList(l.id));
        return { deleted: l.name };
      },
    },
    {
      name: 'set_folder_template',
      description: 'How new tasks in a folder start (null to clear): assignee, needsOk, urgent, remind (minutes), repeat, visibility (ours/mine/theirs/private), tags (ids), dueIn (days), dueTime, nag.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, template: { type: ['object', 'null'] } }, required: ['id', 'template'] },
      run: (hub, a) => {
        const l = mustList(hub, a.id);
        keep(`template ${l.name}`, hub.setListTemplate(l.id, (a.template as Partial<TaskTemplate> | null) ?? null));
        return { folder: l.name, template: hub.list(l.id)?.template ?? null };
      },
    },
    {
      name: 'show_folder_in',
      description: "Show another folder's tasks inside this one too (one way), or stop (on:false).",
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, from: { type: 'string' }, on: { type: 'boolean' } }, required: ['id', 'from'] },
      run: (hub, a) => {
        const l = mustList(hub, a.id);
        mustList(hub, a.from);
        keep(`show in ${l.name}`, hub.setShows(l.id, String(a.from), a.on !== false));
        return { folder: l.name, shows: (hub.list(l.id)?.shows ?? []).map((id) => hub.list(id)?.name ?? id) };
      },
    },
    {
      name: 'reorder_task',
      description: 'Put a task just before another of its siblings (before_id), or last (before_id: null).',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, before_id: { type: ['string', 'null'] } }, required: ['id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        const sibs = hub.siblings(it.listId, it.parentId).filter((s) => s.id !== it.id);
        const idx = a.before_id ? sibs.findIndex((s) => s.id === a.before_id) : sibs.length;
        if (idx < 0) throw new Error('before_id must be a task beside it (same folder, same parent).');
        const order = it.order;
        hub.reorder(it.id, sibs[idx - 1]?.id ?? null, sibs[idx]?.id ?? null);
        keep(`reorder ${it.title}`, () => hub.store.mutate('item', it.id, { order }));
        return { order: hub.siblings(it.listId, it.parentId).map((s) => s.title) };
      },
    },
    {
      name: 'duplicate_task',
      description: 'A copy of a task with its subtasks: next to it, or in another folder / under another task.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, folder_id: { type: 'string' }, parent_id: { type: ['string', 'null'] } }, required: ['id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        const to = a.folder_id || a.parent_id ? { listId: (a.folder_id as string) ?? (a.parent_id ? mustItem(hub, a.parent_id).listId : it.listId), parentId: (a.parent_id as string) ?? null } : undefined;
        const id = hub.duplicate(it.id, to);
        if (!id) throw new Error('It can’t be copied there.');
        keep(`duplicate ${it.title}`, () => void hub.delete(id));
        return taskOut(hub, hub.item(id)!, true);
      },
    },
    {
      name: 'also_in',
      description: 'The same task in another place as well (linked: ticking one ticks both). On a shopping folder it goes in as the thing to buy.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, folder_id: { type: 'string' }, parent_id: { type: ['string', 'null'] } }, required: ['id', 'folder_id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        mustList(hub, a.folder_id);
        const id = hub.alsoIn(it.id, String(a.folder_id), (a.parent_id as string) ?? null);
        if (!id) throw new Error('It is already there, or that is inside it.');
        keep(`also in ${it.title}`, () => void hub.removeCopy(id));
        return { copies: [it, ...hub.copies(it)].map((c) => ({ id: c.id, folder: folderPath(hub, c.listId) })) };
      },
    },
    {
      name: 'remove_copy',
      description: 'Take one linked copy out of its place (the others stay).',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        keep(`remove copy ${it.title}`, hub.removeCopy(it.id));
        return { removed: it.title, from: folderPath(hub, it.listId) };
      },
    },
    {
      name: 'snooze_task',
      description: 'Put a task off: to a day (to: YYYY-MM-DD), or "later" as a notification does (an hour on, the next time of a fixed repeat, or tomorrow), or skip this time of a repeating one (skip: true).',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, to: { type: 'string' }, later: { type: 'boolean' }, skip: { type: 'boolean' } }, required: ['id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        const undo = a.skip ? hub.skip(it.id) : a.to ? hub.snooze(it.id, dateOf(a.to)!) : hub.later(it.id);
        keep(`put off ${it.title}`, undo);
        return taskOut(hub, hub.item(it.id)!);
      },
    },
    {
      name: 'set_ongoing',
      description: 'Swipe a task or a subtask into Ongoing (being done now: my person sees it) or out of it.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, on: { type: 'boolean' } }, required: ['id', 'on'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        keep(`ongoing ${it.title}`, hub.setOngoing(it.id, !!a.on));
        return taskOut(hub, hub.item(it.id)!);
      },
    },
    {
      name: 'set_stock',
      description: 'Keep a thing stocked: how many we have (stock; null stops counting), at or under how many it is to buy (buy_at), and urgent (urgent_at).',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, stock: { type: ['number', 'null'] }, buy_at: { type: ['number', 'null'] }, urgent_at: { type: ['number', 'null'] } }, required: ['id'] },
      run: (hub, a) => {
        const it = mustItem(hub, a.id);
        const patch: Partial<Item> = {};
        if (a.stock !== undefined) patch.stock = a.stock as number | null;
        if (a.buy_at !== undefined) patch.stockAddAt = a.buy_at as number | null;
        if (a.urgent_at !== undefined) patch.stockUrgentAt = a.urgent_at as number | null;
        keep(`stock ${it.title}`, hub.setStock(it.id, patch));
        return taskOut(hub, hub.item(it.id)!);
      },
    },
    {
      name: 'answer_request',
      description: 'For a request I asked for and that waits for my OK: confirm it (ok) or send it back ("Not yet").',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, answer: { type: 'string', enum: ['ok', 'not_yet'] } }, required: ['id', 'answer'] },
      run: (hub, a, ctx) => {
        const it = mustItem(hub, a.id);
        if (!it.submittedAt || it.requestedBy !== hub.meId) throw new Error('That isn’t one waiting for my OK (see list_tasks requests: waiting_for_my_ok).');
        keep(`${a.answer} ${it.title}`, a.answer === 'ok' ? hub.confirm(it.id) : hub.sendBack(it.id));
        // "Not yet" reaches whoever did it, as from the app.
        if (a.answer !== 'ok') ctx?.news?.sentBack(it);
        return taskOut(hub, hub.item(it.id)!);
      },
    },
    {
      name: 'clear_done',
      description: "Clear a folder's ticked tasks away (as Clear in the app; they stay in history).",
      writes: true,
      inputSchema: { type: 'object', properties: { folder_id: { type: 'string' } }, required: ['folder_id'] },
      run: (hub, a) => {
        const l = mustList(hub, a.folder_id);
        keep(`clear ${l.name}`, hub.clearDone([l.id]));
        return folderOut(hub, hub.list(l.id)!);
      },
    },
    {
      name: 'add_shopping',
      description: 'Add things to buy, as typed in the app ("milk", "2 lemons"): sorted into an aisle, brought back if already on the list. Without folder_id: the Shopping folder.',
      writes: true,
      inputSchema: { type: 'object', properties: { text: { type: 'string' }, folder_id: { type: 'string' }, urgent: { type: 'boolean' } }, required: ['text'] },
      run: (hub, a) => {
        const listId = a.folder_id ? mustList(hub, a.folder_id).id : hub.ensureShopRoot();
        const r = hub.addShopping(listId, String(a.text), { urgent: !!a.urgent });
        keep(`buy ${String(a.text)}`, r.kind === 'added' ? () => void hub.delete(r.id) : () => {});
        return { result: r.kind, task: taskOut(hub, hub.item(r.id)!) };
      },
    },
    {
      name: 'star',
      description: 'Put a task or a folder in my Highlights (on: true), or take it out.',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, on: { type: 'boolean' } }, required: ['id', 'on'] },
      run: (hub, a) => {
        const id = String(a.id);
        if (!hub.item(id) && !hub.list(id)) throw new Error('No task or folder with that id.');
        const before = starred(hub);
        setStarred(hub, a.on ? [...before.filter((x) => x !== id), id] : before.filter((x) => x !== id));
        keep(`star ${id}`, () => setStarred(hub, before));
        return { highlights: starred(hub).map((x) => hub.item(x)?.title ?? hub.list(x)?.name ?? x) };
      },
    },
    {
      name: 'thank',
      description: 'A ♡ for something my person did: the history id from get_task (history[].id).',
      writes: true,
      inputSchema: { type: 'object', properties: { history_id: { type: 'string' } }, required: ['history_id'] },
      run: (hub, a) => {
        const log = hub.store.get('log', String(a.history_id));
        if (!log) throw new Error('No such history entry. See get_task.');
        if (log.by === hub.meId) throw new Error('That one is mine: thanks are for what my person did.');
        const was = { thankedBy: log.thankedBy ?? null, thankedAt: log.thankedAt ?? null };
        hub.thank(log.id);
        keep('thanks', () => hub.store.mutate('log', log.id, was));
        return { thanked: hub.member(log.by)?.name ?? log.by, for: log.name ?? hub.item(log.itemId)?.title };
      },
    },
    {
      name: 'list_tags',
      description: 'Our tags (aisles among them), in order, with how many tasks carry each.',
      inputSchema: { type: 'object', properties: {} },
      run: (hub) => {
        const counts = hub.tagCounts();
        return hub.tags().map((t) => ({ id: t.id, name: t.name, ...(t.icon ? { icon: t.icon } : {}), tasks: counts.get(t.id) ?? 0 }));
      },
    },
    {
      name: 'edit_tag',
      description: 'Make a tag (no id), rename it or change its icon (id), or delete it (id, delete: true).',
      writes: true,
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, icon: { type: ['string', 'null'] }, delete: { type: 'boolean' } } },
      run: (hub, a) => {
        if (!a.id) {
          const id = hub.createTag(String(a.name ?? ''), (a.icon as string | null) ?? null);
          if (!id) throw new Error('A tag needs a name, and one that isn’t taken.');
          keep(`tag ${String(a.name)}`, () => void hub.deleteTag(id));
          return hub.tag(id);
        }
        const t = hub.tag(String(a.id));
        if (!t) throw new Error('No such tag. See list_tags.');
        if (a.delete) {
          keep(`delete tag ${t.name}`, hub.deleteTag(t.id));
          return { deleted: t.name };
        }
        const was = { name: t.name, icon: t.icon ?? null };
        hub.updateTag(t.id, { ...(a.name !== undefined ? { name: String(a.name) } : {}), ...(a.icon !== undefined ? { icon: a.icon as string | null } : {}) });
        keep(`tag ${t.name}`, () => hub.updateTag(t.id, was));
        return hub.tag(t.id);
      },
    },
  ];
}
