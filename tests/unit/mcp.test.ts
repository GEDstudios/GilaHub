import { describe, expect, it } from 'vitest';
import { TOOLS } from '../../mcp/tools';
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
});
