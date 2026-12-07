import { describe, expect, it } from 'vitest';
import { folderView, ongoingOf } from '../../src/app/views';
import { person, sync } from './_helpers';

describe('Ongoing (swiped right)', () => {
  it('puts an open task in and takes it out; Undo puts it back', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const id = guy.addItem(l, { title: 'Paint the hall' });
    const undo = guy.setOngoing(id, true);
    expect(guy.item(id)).toMatchObject({ ongoingBy: 'guy' });
    expect(guy.item(id)?.ongoingAt).toBeGreaterThan(0);
    undo();
    expect(guy.item(id)?.ongoingAt).toBeNull();
  });

  it('a subtask goes in by itself; ticked it waits in the card, and Clear only takes it out (still ticked, under its task)', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const hall = guy.addItem(l, { title: 'Paint the hall' });
    const paint = guy.addItem(l, { title: 'Buy paint', parentId: hall });
    const tape = guy.addItem(l, { title: 'Tape the edges', parentId: hall });
    const card = () => {
      const o = ongoingOf(folderView(guy, l, false, 'list', {}));
      return { open: o.open.map((i) => i.title), done: o.done.map((i) => i.title) };
    };
    const undo = guy.setOngoing(paint, true);
    expect(guy.item(paint)).toMatchObject({ ongoingBy: 'guy' });
    expect(card()).toEqual({ open: ['Buy paint'], done: [] });
    // Its task stays where it was: it isn't the one in Ongoing.
    expect(guy.item(hall)?.ongoingAt ?? null).toBeNull();
    undo();
    expect(card()).toEqual({ open: [], done: [] });

    guy.setOngoing(paint, true);
    guy.toggle(paint);
    expect(card()).toEqual({ open: [], done: ['Buy paint'] });
    const unclear = guy.clearDone([l], [paint]);
    expect(guy.item(paint)).toMatchObject({ done: true, ongoingAt: null });
    expect(guy.item(paint)?.archived ?? false).toBe(false);
    expect(card()).toEqual({ open: [], done: [] });
    unclear();
    expect(card()).toEqual({ open: [], done: ['Buy paint'] });
    // Left there half a day, it leaves by itself, the same way.
    guy.autoArchive(Date.now() + 13 * 3600_000);
    expect(guy.item(paint)).toMatchObject({ done: true, ongoingAt: null });
    expect(guy.item(paint)?.archived ?? false).toBe(false);

    // With its task in Ongoing too, it's there once: under its task's row.
    guy.setOngoing(tape, true);
    guy.setOngoing(hall, true);
    expect(card()).toEqual({ open: ['Paint the hall'], done: [] });
    // Its task cleared away, it goes with it.
    guy.setOngoing(hall, false);
    expect(card()).toEqual({ open: ['Tape the edges'], done: [] });
    guy.toggle(hall);
    guy.clearDone([l], [hall]);
    expect(card()).toEqual({ open: [], done: [] });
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

  it('emptied in one go: the ticked filed, the rest back in their lists not ticked; one Undo puts it all back', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const call = guy.addItem(l, { title: 'Call the bank' });
    const shelf = guy.addItem(l, { title: 'Fix the shelf' });
    const hall = guy.addItem(l, { title: 'Paint the hall' });
    const paint = guy.addItem(l, { title: 'Buy paint', parentId: hall });
    for (const id of [call, shelf, paint]) guy.setOngoing(id, true);
    guy.toggle(call);
    const view = () => folderView(guy, l, false, 'list', {});
    const o = ongoingOf(view());
    expect(o.open.map((i) => i.title).sort()).toEqual(['Buy paint', 'Fix the shelf']);
    const undo = guy.emptyOngoing([l], o.open.map((i) => i.id), o.done.map((i) => i.id));
    expect(ongoingOf(view())).toEqual({ open: [], done: [] });
    expect(guy.item(call)).toMatchObject({ done: true, archived: true });
    expect(guy.item(shelf)).toMatchObject({ ongoingAt: null });
    expect(guy.item(shelf)?.done ?? false).toBe(false);
    expect(guy.item(paint)?.done ?? false).toBe(false);
    expect(view().open.map((i) => i.title)).toContain('Fix the shelf');
    undo();
    const back = ongoingOf(view());
    expect({ open: back.open.map((i) => i.title).sort(), done: back.done.map((i) => i.title) }).toEqual({ open: ['Buy paint', 'Fix the shelf'], done: ['Call the bank'] });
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
