import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sent through runtime.notifyMembers: record what would go out instead of reaching a relay.
type Sent = { to: string[]; kind?: string; title: string; body?: string; url?: string };
const sent: Sent[] = [];
vi.mock('../../src/app/runtime', () => ({
  notifyMembers: async (_rt: unknown, to: string[], note: Omit<Sent, 'to'>) => {
    sent.push({ to, kind: note.kind, title: note.title, body: note.body, url: note.url });
  },
  enablePush: async () => 'on',
}));

import { Activity, told } from '../../src/app/activity';
import { afterTick, notifyAsked } from '../../src/app/notify';
import type { Runtime } from '../../src/app/runtime';
import { History, quietly } from '../../src/core/history';
import type { Hub } from '../../src/core/hub';
import { today } from '../../src/core/dates';
import { couple, listNamed, pairedPhone, sync } from './_helpers';

/** Guy's phone, knowing Hila, with what he does there being listened to. */
async function listening() {
  const hub = await pairedPhone({ color: 'lemon', seed: ['todo'] });
  const rt = { hub, store: hub.store } as Runtime;
  const activity = new Activity(rt).start();
  return { hub, rt, activity, todo: listNamed(hub, 'To do') };
}

const said = () => sent.map((s) => `${s.title} | ${s.body}`);

describe('my person hears what I add and what I tick off', () => {
  beforeEach(() => {
    sent.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a new task: who, where, and its name; it opens the task', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Call the plumber' });
    await activity.flush();
    expect(sent).toEqual([{ to: ['hila'], kind: 'added', title: 'Guy added to To do', body: 'Call the plumber', url: `/i/${id}` }]);
    // Said once.
    await activity.flush();
    expect(sent).toHaveLength(1);
  });

  it('a subtask says the task it is under', async () => {
    const { hub, activity, todo } = await listening();
    const fence = hub.addItem(todo.id, { title: 'Paint the fence' });
    await activity.flush();
    sent.length = 0;
    hub.addItem(todo.id, { title: 'Buy brushes', parentId: fence });
    await activity.flush();
    expect(said()).toEqual(['Guy added to Paint the fence | Buy brushes']);
  });

  it('several in a row are one note: how many, where, and their names', async () => {
    const { hub, activity, todo } = await listening();
    for (const t of ['Milk', 'Eggs', 'Bread']) hub.addItem(todo.id, { title: t });
    await activity.flush();
    expect(sent).toEqual([{ to: ['hila'], kind: 'added', title: 'Guy added 3 to To do', body: 'Milk · Eggs · Bread', url: `/l/${todo.id}` }]);
    sent.length = 0;
    const other = hub.createList({ name: 'Trip' });
    for (const t of ['One', 'Two', 'Three', 'Four', 'Five']) hub.addItem(todo.id, { title: t });
    hub.addItem(other, { title: 'Six' });
    await activity.flush();
    expect(sent).toEqual([{ to: ['hila'], kind: 'added', title: 'Guy added 6 things', body: 'One · Two · Three · Four +2', url: '/' }]);
  });

  it('a task made with its subtasks is the task alone', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Pack for the trip' });
    hub.addItem(todo.id, { title: 'Passports', parentId: id });
    hub.addItem(todo.id, { title: 'Chargers', parentId: id });
    await activity.flush();
    expect(said()).toEqual(['Guy added to To do | Pack for the trip']);
  });

  it('ticking says it is done; ticked with its subtasks, or in two places at once, it is said once', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Call the plumber' });
    const step = hub.addItem(todo.id, { title: 'Find the number', parentId: id });
    const other = hub.createList({ name: 'This week' });
    hub.alsoIn(id, other);
    await activity.flush();
    // (Put in another folder as well, it's still the one new thing.)
    expect(said()).toEqual(['Guy added to To do | Call the plumber']);
    sent.length = 0;
    hub.toggle(id, { withChildren: true });
    expect(hub.item(step)?.done).toBe(true);
    await activity.flush();
    expect(sent).toEqual([{ to: ['hila'], kind: 'did', title: 'Guy did it', body: 'Call the plumber', url: `/i/${id}` }]);
  });

  it('several ticked in a row are one note', async () => {
    const { hub, activity, todo } = await listening();
    const ids = ['Milk', 'Eggs'].map((t) => hub.addItem(todo.id, { title: t }));
    await activity.flush();
    sent.length = 0;
    for (const id of ids) hub.toggle(id);
    await activity.flush();
    expect(said()).toEqual(['Guy did 2 things | Milk · Eggs']);
  });

  it('added and ticked in the same breath is only the news that it is done', async () => {
    const { hub, activity, todo } = await listening();
    hub.toggle(hub.addItem(todo.id, { title: 'Take out the bins' }));
    await activity.flush();
    expect(said()).toEqual(['Guy did it | Take out the bins']);
  });

  it('an Undo before it is said means nothing is said', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Milk' });
    hub.delete(id);
    await activity.flush();
    const kept = hub.addItem(todo.id, { title: 'Eggs' });
    await activity.flush();
    sent.length = 0;
    hub.toggle(kept)();
    await activity.flush();
    expect(sent).toEqual([]);
  });

  it('undo and redo from the keyboard: undone it is not said, done again it is', async () => {
    const { hub, activity, todo } = await listening();
    const history = new History(hub.store);
    const id = hub.addItem(todo.id, { title: 'Milk' });
    history.close();
    await activity.flush();
    sent.length = 0;
    hub.toggle(id);
    history.close();
    history.undo();
    await activity.flush();
    expect(sent).toEqual([]);
    history.redo();
    expect(hub.item(id)?.done).toBe(true);
    await activity.flush();
    expect(said()).toEqual(['Guy did it | Milk']);
  });

  it('a repeating thing done this time is said; taken back, it is not', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Water the plants', repeat: { type: 'interval', every: 1, unit: 'week', from: 'done' } });
    await activity.flush();
    sent.length = 0;
    hub.completeRepeating(id, today());
    await activity.flush();
    expect(said()).toEqual(['Guy did it | Water the plants']);
    sent.length = 0;
    // Again, and taken back: what's left is the time before, also mine. Not news.
    hub.completeRepeating(id, today())();
    await activity.flush();
    expect(sent).toEqual([]);
  });

  it('a kept-stocked thing counted back up is done; counted down, it is not', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Coffee' });
    hub.setStock(id, { stock: 1, stockAddAt: 1 });
    await activity.flush();
    sent.length = 0;
    hub.setStock(id, { stock: 3 });
    await activity.flush();
    expect(said()).toEqual(['Guy did it | Coffee']);
    sent.length = 0;
    hub.setStock(id, { stock: 1 });
    hub.setStock(id, { stock: 3 })();
    await activity.flush();
    expect(sent).toEqual([]);
  });

  it('done before and added again is said as added', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Milk' });
    hub.toggle(id);
    await activity.flush();
    sent.length = 0;
    expect(hub.add(todo.id, { title: 'milk' }).kind).toBe('revived');
    await activity.flush();
    expect(said()).toEqual(['Guy added to To do | Milk']);
  });

  it('never an "Only me" thing, and never to someone who turned these off', async () => {
    const { hub, activity, todo } = await listening();
    const secret = hub.addItem(todo.id, { title: 'Ring', visibility: 'private' });
    hub.toggle(secret);
    const mine = hub.createList({ name: 'Diary', visibility: 'private' });
    hub.addItem(mine, { title: 'Dear diary' });
    await activity.flush();
    expect(sent).toEqual([]);
    hub.upsertMember('hila', { activityAlerts: false });
    hub.toggle(hub.addItem(todo.id, { title: 'Milk' }));
    await activity.flush();
    expect(sent).toEqual([]);
    hub.upsertMember('hila', { activityAlerts: true });
    hub.addItem(todo.id, { title: 'Eggs' });
    await activity.flush();
    expect(said()).toEqual(['Guy added to To do | Eggs']);
  });

  it('what they already heard in its own words (an ask, "did it") is not said again', async () => {
    const { hub, rt, activity, todo } = await listening();
    const ask = hub.item(hub.addItem(todo.id, { title: 'Fix the kettle', assignee: 'hila' }))!;
    notifyAsked(rt, hub, ask, 'hila');
    // Hila asked Guy; Guy does it.
    const asked = hub.addItem(todo.id, { title: 'Water the plants', assignee: 'guy' });
    told(hub, asked);
    hub.store.mutate('item', asked, { requestedBy: 'hila' });
    hub.toggle(asked);
    afterTick(rt, hub, asked);
    await activity.flush();
    expect(said()).toEqual(['Guy asks | Fix the kettle', 'Guy did it | Water the plants']);
  });

  it('the app’s own upkeep, a restored backup, and what my person did are not mine to tell', async () => {
    const { hub, activity, todo } = await listening();
    const id = hub.addItem(todo.id, { title: 'Milk' });
    await activity.flush();
    sent.length = 0;
    quietly(hub.store, () => hub.toggle(id));
    hub.importBackup({
      item: [{ id: 'old1', listId: todo.id, parentId: null, title: 'From last year', done: true, doneAt: 5000, doneBy: 'guy', order: 'a0', createdAt: 1000, createdBy: 'guy' }],
      log: [{ id: 'oldlog', itemId: 'old1', kind: 'done', at: 5000, by: 'guy' }],
    });
    expect(hub.item('old1')?.title).toBe('From last year');
    await activity.flush();
    expect(sent).toEqual([]);
  });

  it('what arrives from my person’s phone is theirs to tell, not mine', async () => {
    const { guy, hila } = await couple({ seed: ['todo'] });
    const mine = new Activity({ hub: guy, store: guy.store } as Runtime).start();
    const theirs = new Activity({ hub: hila, store: hila.store } as Runtime).start();
    const todo = listNamed(hila, 'To do');
    const id = hila.addItem(todo.id, { title: 'Book the dentist' });
    sync(guy, hila);
    await mine.flush();
    expect(sent).toEqual([]);
    await theirs.flush();
    expect(sent).toEqual([{ to: ['guy'], kind: 'added', title: 'Hila added to To do', body: 'Book the dentist', url: `/i/${id}` }]);
  });

  it('waits until I have been still for a moment, and never holds the first thing too long', async () => {
    vi.useFakeTimers();
    const hub: Hub = await pairedPhone({ seed: ['todo'] });
    const todo = listNamed(hub, 'To do');
    new Activity({ hub, store: hub.store } as Runtime, { wait: 1000, max: 2500 }).start();
    hub.addItem(todo.id, { title: 'Milk' });
    await vi.advanceTimersByTimeAsync(900);
    hub.addItem(todo.id, { title: 'Eggs' });
    await vi.advanceTimersByTimeAsync(900);
    expect(sent).toEqual([]);
    hub.addItem(todo.id, { title: 'Bread' });
    await vi.advanceTimersByTimeAsync(600);
    // Still going, but the first has waited long enough.
    hub.addItem(todo.id, { title: 'Salt' });
    await vi.advanceTimersByTimeAsync(150);
    expect(said()).toEqual(['Guy added 4 to To do | Milk · Eggs · Bread · Salt']);
  });
});
