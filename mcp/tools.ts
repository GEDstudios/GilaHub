import type { Hub, ItemVisibility, NewItem, Undo } from '../src/core/hub';
import type { Item, List, RepeatRule, Visibility } from '../src/core/model';

/**
 * What Claude may do with the hub: read folders and tasks, and change them through the Hub, the
 * same methods the app's screens call, so every privacy rule, twin and log holds. Each change
 * keeps its Undo, and `undo` takes back the last one made here.
 */

type Json = Record<string, unknown>;
export interface Tool {
  name: string;
  description: string;
  inputSchema: Json;
  run(hub: Hub, args: Json): unknown;
  writes?: boolean;
}

const undos: Array<{ what: string; undo: Undo }> = [];
const keep = (what: string, undo: Undo) => undos.push({ what, undo });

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
    ...(it.paused ? { paused: true } : {}),
    ...(it.urgent ? { urgent: true } : {}),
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
      .map((l) => ({ kind: l.kind, at: new Date(l.at).toISOString(), by: name(hub, l.by) }));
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
  urgent: { type: 'boolean' },
  notes: { type: ['string', 'null'] },
  assignee: { type: ['string', 'null'], description: '"me", "partner", "both", "turns", a member\'s name, or null for nobody in particular.' },
};

// ---------- the tools ----------

export const TOOLS: Tool[] = [
  {
    name: 'household',
    description: "Who is in this household, which of them Claude is acting as, and today's date. Call first.",
    inputSchema: { type: 'object', properties: {} },
    run: (hub) => ({
      acting_as: hub.me()?.name ?? hub.meId,
      members: hub.members().map((m) => ({ id: m.id, name: m.name, you: m.id === hub.meId })),
      today: new Date().toLocaleDateString('sv'),
      now: new Date().toString(),
      note: "Claude sees shared things and the acting member's private things, never the partner's private things.",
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
      items = items.filter(
        (it) =>
          live(hub, it) &&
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
        visibility: { type: 'string', enum: VIS, description: '"ours" (default in a shared folder), "mine" (seen by both, mine), "private" (only me).' },
        tags: { type: 'array', items: { type: 'string' } },
        ...dateProps,
      },
      required: ['folder_id', 'title'],
    },
    run: (hub, a) => {
      const list = mustList(hub, a.folder_id);
      if (a.parent_id) mustItem(hub, a.parent_id);
      const input: NewItem = {
        title: String(a.title),
        parentId: (a.parent_id as string) ?? null,
        notes: (a.notes as string) ?? null,
        due: dateOf(a.due) ?? null,
        dueTime: timeOf(a.due_time) ?? null,
        remind: (a.remind_minutes_before as number | null) ?? null,
        repeat: (a.repeat as RepeatRule | null) ?? null,
        urgent: !!a.urgent,
        ...(a.assignee !== undefined ? { assignee: assigneeOf(hub, a.assignee) } : {}),
        ...(a.visibility ? { visibility: visOf(a.visibility) } : {}),
        ...(a.tags ? { tags: tagIds(hub, a.tags) } : {}),
      };
      const r = hub.add(list.id, input);
      keep(`add ${input.title}`, () => hub.delete(r.id));
      return { result: r.kind, task: taskOut(hub, hub.item(r.id)!) };
    },
  },
  {
    name: 'update_task',
    description: 'Change a task: its title, notes, due day and time, reminder, repeat, urgency, who it is for, tags. Leave out what stays.',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, paused: { type: 'boolean', description: 'Pause a repeating task (seasonal).' }, ...dateProps },
      required: ['id'],
    },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      const f: Partial<Item> = {};
      if (a.title !== undefined) f.title = String(a.title);
      if (a.notes !== undefined) f.notes = (a.notes as string | null) || null;
      if (a.due !== undefined) f.due = dateOf(a.due);
      if (a.due_time !== undefined) f.dueTime = timeOf(a.due_time);
      if (a.remind_minutes_before !== undefined) f.remind = a.remind_minutes_before as number | null;
      if (a.repeat !== undefined) f.repeat = a.repeat as RepeatRule | null;
      if (a.urgent !== undefined) f.urgent = !!a.urgent;
      const steps: Undo[] = [];
      if (Object.keys(f).length) steps.push(hub.updateItem(it.id, f));
      if (a.assignee !== undefined) {
        const before = it.assignee ?? null;
        hub.assign(it.id, assigneeOf(hub, a.assignee));
        steps.push(() => hub.assign(it.id, before));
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
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, done: { type: 'boolean', description: 'Default true.' } }, required: ['id'] },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      const want = a.done ?? true;
      if (!it.repeat && it.done === want) return { unchanged: true, task: taskOut(hub, it) };
      if (it.repeat && !want) throw new Error('A repeating task is never left ticked: it already moved on to its next time.');
      keep(`tick ${it.title}`, hub.toggle(it.id));
      return taskOut(hub, hub.item(it.id)!);
    },
  },
  {
    name: 'move_task',
    description: 'Move a task to another folder, and/or under another task (parent_id), or out to the top of its folder (parent_id: null).',
    writes: true,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, folder_id: { type: 'string' }, parent_id: { type: ['string', 'null'] } },
      required: ['id'],
    },
    run: (hub, a) => {
      const it = mustItem(hub, a.id);
      const from = { listId: it.listId, parentId: it.parentId };
      if (a.folder_id) mustList(hub, a.folder_id);
      const parent = a.parent_id ? mustItem(hub, a.parent_id) : null;
      hub.move(it.id, { listId: (a.folder_id as string) ?? parent?.listId ?? it.listId, ...(a.parent_id !== undefined ? { parentId: (a.parent_id as string) ?? null } : {}) });
      keep(`move ${it.title}`, () => hub.move(it.id, from));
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
  {
    name: 'undo',
    description: 'Take back the last change Claude made in this conversation (repeat to go further back).',
    writes: true,
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const last = undos.pop();
      if (!last) return { undone: null, note: 'Nothing of mine left to undo.' };
      last.undo();
      return { undone: last.what };
    },
  },
];
