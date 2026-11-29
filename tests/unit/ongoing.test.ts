import { describe, expect, it } from 'vitest';
import { folderView, ongoingOf } from '../../src/app/views';
import { person, sync } from './_helpers';

describe('Ongoing (swiped right)', () => {
  it('puts an open top-level task in and takes it out; Undo puts it back', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const id = guy.addItem(l, { title: 'Paint the hall' });
    const step = guy.addItem(l, { title: 'Buy paint', parentId: id });
    const undo = guy.setOngoing(id, true);
    expect(guy.item(id)).toMatchObject({ ongoingBy: 'guy' });
    expect(guy.item(id)?.ongoingAt).toBeGreaterThan(0);
    undo();
    expect(guy.item(id)?.ongoingAt).toBeNull();
    // A subtask doesn't go in by itself.
    guy.setOngoing(step, true);
    expect(guy.item(step)?.ongoingAt ?? null).toBeNull();
  });

  it('a ticked one stays in until cleared; Clear files it away', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const id = guy.addItem(l, { title: 'Call the bank' });
    guy.setOngoing(id, true);
    guy.toggle(id);
    expect(guy.item(id)).toMatchObject({ done: true });
    expect(guy.item(id)?.ongoingAt).toBeGreaterThan(0);
    guy.clearDone([l], [id]);
    expect(guy.item(id)?.archived).toBe(true);
  });

  it('a repeating one done this time leaves Ongoing (it is back for next time)', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'Chores' });
    const id = guy.addItem(l, { title: 'Water the plants', due: '2026-11-26', repeat: { type: 'interval', every: 3, unit: 'day', from: 'done' } as never });
    guy.setOngoing(id, true);
    const undo = guy.toggle(id);
    expect(guy.item(id)?.ongoingAt ?? null).toBeNull();
    undo();
    expect(guy.item(id)?.ongoingAt).toBeGreaterThan(0);
  });

  it('a kept-stocked thing goes in while it is one to buy; counted back up it is done there, and Clear only takes it out', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'Pantry' });
    const oil = guy.addItem(l, { title: 'Olive oil' });
    const bread = guy.addItem(l, { title: 'Bread' });
    const card = () => {
      const o = ongoingOf(folderView(guy, l, false, 'list', {}));
      return { open: o.open.map((i) => i.title).sort(), done: o.done.map((i) => i.title).sort() };
    };
    // Stocked up, it isn't a task: nothing to be on.
    guy.setStock(oil, { stock: 3, stockAddAt: 1, stockUrgentAt: 0 });
    guy.setOngoing(oil, true);
    expect(guy.item(oil)?.ongoingAt ?? null).toBeNull();
    // Down to its buy-at count, it's one to buy, and goes in like any task.
    guy.setStock(oil, { stock: 1 });
    guy.setOngoing(oil, true);
    guy.setOngoing(bread, true);
    expect(card()).toEqual({ open: ['Bread', 'Olive oil'], done: [] });
    // Bought: counted, not ticked. It's done in the card, and not yet back under In stock.
    const unbuy = guy.setStock(oil, { stock: 4 });
    guy.toggle(bread);
    expect(card()).toEqual({ open: [], done: ['Bread', 'Olive oil'] });
    expect(guy.item(oil)?.done ?? false).toBe(false);
    // Counted back down, it's a row to do again.
    unbuy();
    expect(card()).toEqual({ open: ['Olive oil'], done: ['Bread'] });
    guy.setStock(oil, { stock: 4 });
    // Clear files the ticked away; the counted one only leaves Ongoing, for In stock. Undo: both back.
    const undo = guy.clearDone([l], [oil, bread]);
    expect(guy.item(bread)?.archived).toBe(true);
    expect(guy.item(oil)).toMatchObject({ stock: 4, ongoingAt: null });
    expect(guy.item(oil)?.archived ?? false).toBe(false);
    expect(card()).toEqual({ open: [], done: [] });
    expect(folderView(guy, l, false, 'list', {}).stocked.map((i) => i.title)).toEqual(['Olive oil']);
    undo();
    expect(card()).toEqual({ open: [], done: ['Bread', 'Olive oil'] });
    // Left there half a day, the card clears itself.
    guy.autoArchive(Date.now() + 13 * 3600_000);
    expect(card()).toEqual({ open: [], done: [] });
    expect(guy.item(oil)).toMatchObject({ stock: 4, ongoingAt: null });
  });

  it('my person sees what I am on, and who is on it', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    const l = guy.createList({ name: 'Home' });
    const id = guy.addItem(l, { title: 'Fix the shelf' });
    sync(guy, hila);
    guy.setOngoing(id, true);
    sync(guy, hila);
    expect(hila.item(id)).toMatchObject({ ongoingBy: 'guy' });
    hila.setOngoing(id, false);
    sync(guy, hila);
    expect(guy.item(id)?.ongoingAt ?? null).toBeNull();
  });
});
