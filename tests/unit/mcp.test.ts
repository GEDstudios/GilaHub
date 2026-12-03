import { describe, expect, it } from 'vitest';
import { TOOLS, toolsFor } from '../../mcp/tools';
import { sessionFromInvite, type InvitePayload, type Session } from '../../src/core/session';
import { person, sync } from './_helpers';

/** Claude's connector: what it reads, what it may change, and that it never sees my person's private things. */
const tool = (name: string) => TOOLS.find((t) => t.name === name)!;

describe("Claude's connector", () => {
  it('reads ours and mine, never my partner’s private things', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    hila.upsertMember('hila', { name: 'Hila', color: 'pink', createdAt: 2 });
    const home = guy.createList({ name: 'Home' });
    guy.add(home, { title: 'Fix the tap', due: '2026-01-02' });
    const hers = hila.createList({ name: 'Hers', visibility: 'private' });
    hila.add(hers, { title: 'Secret' });
    sync(guy, hila);
    const out = JSON.stringify(tool('list_tasks').run(guy, {}));
    expect(out).toContain('Fix the tap');
    expect(out).not.toContain('Secret');
    expect((tool('list_tasks').run(guy, { due_before: '2026-01-01' }) as { count: number }).count).toBe(0);
  });

  it('adds, changes and ticks through the Hub, each change undoable', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    hila.upsertMember('hila', { name: 'Hila', color: 'pink', createdAt: 2 });
    sync(guy, hila);
    const home = guy.createList({ name: 'Home' });
    const { task } = tool('add_task').run(guy, { folder_id: home, title: 'Call the plumber', assignee: 'partner', due: '2026-03-04' }) as { task: { id: string } };
    expect(guy.item(task.id)?.assignee).toBe('hila');
    tool('update_task').run(guy, { id: task.id, notes: 'after 10', urgent: true });
    tool('complete_task').run(guy, { id: task.id });
    sync(guy, hila);
    expect(hila.item(task.id)).toMatchObject({ notes: 'after 10', urgent: true, done: true });
    tool('undo').run(guy, {});
    tool('undo').run(guy, {});
    expect(guy.item(task.id)).toMatchObject({ done: false, urgent: false });
    expect(() => tool('update_task').run(guy, { id: task.id, due: 'tomorrow' })).toThrow(/YYYY-MM-DD/);
  });

  it('works folders as a person does: rename, nest, reorder, template, delete, each undoable', async () => {
    const guy = await person('guy');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    const home = guy.createList({ name: 'Home' });
    const work = guy.createList({ name: 'Work' });
    tool('update_folder').run(guy, { id: work, name: 'Office', parent_id: home, color: 'mint' });
    expect(guy.list(work)).toMatchObject({ name: 'Office', parentId: home, color: 'mint' });
    tool('undo').run(guy, {});
    expect(guy.list(work)).toMatchObject({ name: 'Work', parentId: null });
    const a = guy.add(home, { title: 'A' }).id;
    const b = guy.add(home, { title: 'B' }).id;
    expect((tool('reorder_task').run(guy, { id: b, before_id: a }) as { order: string[] }).order).toEqual(['B', 'A']);
    tool('set_ongoing').run(guy, { id: a, on: true });
    expect(guy.item(a)?.ongoingAt).toBeTruthy();
    tool('delete_folder').run(guy, { id: home });
    expect(guy.list(home)).toBeUndefined();
    tool('undo').run(guy, {});
    expect(guy.list(home)?.name).toBe('Home');
    expect(TOOLS.map((t) => t.name)).toContain('undo_last_run');
  });

  it('refuses what the app couldn’t read, and a refused change writes nothing', async () => {
    const guy = await person('guy');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    const home = guy.createList({ name: 'Home' });
    const inner = guy.createList({ name: 'Inner', parentId: home });
    expect(() => tool('add_task').run(guy, { folder_id: home, title: 'x', repeat: { type: 'interval', every: 'often' } })).toThrow(/repeat/);
    expect(() => tool('add_task').run(guy, { folder_id: home, title: 'x', repeat: { type: 'weekdays', days: [9] } })).toThrow(/repeat/);
    const ok = tool('add_task').run(guy, { folder_id: home, title: 'Bins', repeat: { type: 'weekdays', days: [3, 1] } }) as { task: { id: string } };
    expect(guy.item(ok.task.id)?.repeat).toEqual({ type: 'weekdays', days: [1, 3] });
    expect(() => tool('update_folder').run(guy, { id: home, name: 'Renamed', parent_id: inner })).toThrow(/inside itself/);
    expect(guy.list(home)?.name).toBe('Home');
    const flour = guy.add(home, { title: 'Flour' }).id;
    guy.setStock(flour, { stock: 3 });
    expect(() => tool('complete_task').run(guy, { id: flour })).toThrow(/set_stock/);
  });

  it('notifies again on set days without making the task repeat (notify_again, the app’s nag)', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    hila.upsertMember('hila', { name: 'Hila', color: 'pink', createdAt: 2 });
    sync(guy, hila);
    const home = guy.createList({ name: 'Us' });
    const parent = guy.add(home, { title: 'Day off', due: '2026-11-26', remind: 0, nag: { type: 'weekdays', days: [1, 3, 4] } }).id;
    // Claude sees it on the parent...
    expect((tool('get_task').run(guy, { id: parent }) as { notify_again: unknown }).notify_again).toEqual({ type: 'weekdays', days: [1, 3, 4] });
    // ...and sets the same on a subtask: Mon/Wed/Thu, no repeat.
    const { task } = tool('add_task').run(guy, { folder_id: home, parent_id: parent, title: 'Ask them', assignee: 'Hila', due: '2026-12-02', remind_minutes_before: 0, notify_again: { type: 'weekdays', days: [4, 1, 3] } }) as { task: { id: string } };
    expect(guy.item(task.id)).toMatchObject({ nag: { type: 'weekdays', days: [1, 3, 4] }, repeat: null, assignee: 'hila' });
    // Every 30 minutes, the app's way.
    tool('update_task').run(guy, { id: task.id, notify_again: { type: 'interval', mins: 30 } });
    expect(guy.item(task.id)?.nag).toEqual({ type: 'interval', every: 1, unit: 'day', from: 'schedule', mins: 30 });
    // No reminder, no "again".
    expect(() => tool('add_task').run(guy, { folder_id: home, title: 'x', due: '2026-12-02', notify_again: { type: 'weekdays', days: [1] } })).toThrow(/reminder/);
    tool('update_task').run(guy, { id: task.id, remind_minutes_before: null });
    expect(guy.item(task.id)?.nag).toBeNull();
  });

  it('adds as New in the app does: the folder’s template, an ask that tells my person, stars and filters', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    hila.upsertMember('hila', { name: 'Hila', color: 'pink', createdAt: 2 });
    sync(guy, hila);
    const bills = guy.createList({ name: 'Bills' });
    guy.setListTemplate(bills, { remind: 0, dueIn: 1, notes: 'Pay from the joint account', steps: ['Check the amount', 'Pay'], urgent: true });
    const heard: string[] = [];
    const ctx = {
      session: undefined as never,
      news: { asked: (id: string, to: string | null | undefined) => heard.push(`asked ${guy.item(id)?.title} of ${to}`), ticked: (id: string) => heard.push(`ticked ${guy.item(id)?.title}`), sentBack: () => heard.push('back'), flush: async () => {} },
    };
    const { task } = tool('add_task').run(guy, { folder_id: bills, title: 'Electricity', assignee: 'partner', needs_ok: true }, ctx) as { task: { id: string } };
    const it = guy.item(task.id)!;
    expect(it).toMatchObject({ remind: 0, urgent: true, notes: 'Pay from the joint account', assignee: 'hila', needsOk: true, requestedBy: 'guy' });
    expect(it.due).toBeTruthy();
    expect(guy.childrenOf(task.id).map((c) => c.title)).toEqual(['Check the amount', 'Pay']);
    expect(heard).toEqual(['asked Electricity of hila']);
    // Said outright wins over the template; and without it, none of it.
    const plain = tool('add_task').run(guy, { folder_id: bills, title: 'Water', use_template: false }, ctx) as { task: { id: string } };
    expect(guy.item(plain.task.id)?.urgent).toBe(false);
    expect(guy.item(plain.task.id)?.notes).toBeFalsy();
    // A repeating ask never waits for an OK.
    const rep = tool('add_task').run(guy, { folder_id: bills, title: 'Rent', assignee: 'partner', needs_ok: true, repeat: { type: 'monthdays', days: [1] } }, ctx) as { task: { id: string } };
    expect(guy.item(rep.task.id)?.needsOk).toBeFalsy();
    // Stars, and the filters that find asks and stars.
    tool('star').run(guy, { id: task.id, on: true });
    expect((tool('list_tasks').run(guy, { starred: true }) as { tasks: Array<{ title: string }> }).tasks.map((t) => t.title)).toEqual(['Electricity']);
    expect((tool('list_tasks').run(guy, { requests: 'asked_by_me', top_level_only: true }) as { tasks: Array<{ title: string }> }).tasks.map((t) => t.title).sort()).toEqual(['Electricity', 'Rent']);
    tool('complete_task').run(guy, { id: plain.task.id }, ctx);
    expect(heard).toContain('ticked Water');
  });

  it('read only: a read-only code makes a reader, which looks and changes nothing', async () => {
    const base: InvitePayload = { v: 1, kind: 'device', householdId: 'h1', householdKey: 'k', apiBase: '', from: 'guy', memberId: 'guy', personalKey: 'p' };
    expect(sessionFromInvite({ ...base, readOnly: true }).readOnly).toBe(true);
    expect(sessionFromInvite(base).readOnly).toBeUndefined();
    // A partner code can't make a reader: it was never a device of mine.
    expect(sessionFromInvite({ ...base, kind: 'partner', readOnly: true }).readOnly).toBeUndefined();

    // Offered: only the tools that look.
    const offered = toolsFor(true).map((t) => t.name);
    expect(offered).toEqual(expect.arrayContaining(['household', 'list_folders', 'list_tasks', 'get_task', 'list_tags']));
    expect(toolsFor(true).some((t) => t.writes)).toBe(false);
    expect(offered).not.toContain('my_runs');
    expect(toolsFor(false)).toBe(TOOLS);

    const guy = await person('guy');
    const reader = await person('guy', { device: 'dev-agent' });
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    const home = guy.createList({ name: 'Home' });
    const t = guy.add(home, { title: 'Fix the tap' }).id;
    sync(guy, reader);
    reader.store.readOnly = true;
    const ctx = { session: { readOnly: true } as Session };
    // What others write still comes in.
    guy.updateItem(t, { notes: 'washer' });
    sync(guy, reader);
    expect(JSON.stringify(tool('get_task').run(reader, { id: t }, ctx))).toContain('washer');
    expect(tool('household').run(reader, {}, ctx)).toMatchObject({ read_only: true });
    // Every write is refused before it touches anything, even through a tool the reader isn't offered.
    expect(() => tool('complete_task').run(reader, { id: t }, ctx)).toThrow(/Read only/);
    expect(() => reader.createList({ name: 'Mine' })).toThrow(/Read only/);
    expect(() => reader.updateItem(t, { title: 'Gone' })).toThrow(/Read only/);
    expect(reader.item(t)).toMatchObject({ title: 'Fix the tap', done: false });
    expect(reader.store.outboxSize()).toBe(0);
    expect(reader.store.reseed()).toBe(0);
  });
});
