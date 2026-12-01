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
});
