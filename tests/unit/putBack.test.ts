import { describe, expect, it } from 'vitest';
import { putBack } from '../../src/app/putBack';
import { setItemVis } from '../../src/app/privacy';
import { couple, person, sync } from './_helpers';

describe('One Undo for what was changed from a row’s “…” menu', () => {
  it('puts several changes back together; nothing to undo when nothing is different after all', async () => {
    const guy = await person('guy');
    const l = guy.createList({ name: 'To do' });
    const id = guy.addItem(l, { title: 'Paint the hall' });
    const c = putBack(guy, id);
    expect(c.undo()).toBeNull();
    c.write(() => guy.updateItem(id, { urgent: true }));
    c.write(() => guy.updateItem(id, { urgent: false }));
    c.write(() => void guy.setOngoing(id, true));
    c.write(() => void guy.setOngoing(id, false));
    c.write(() => guy.updateItem(id, { due: '2030-01-02' }));
    c.write(() => guy.updateItem(id, { due: '2030-01-03', remind: 0 }));
    c.write(() => void guy.setStock(id, { stock: 2, stockAddAt: 1, stockUrgentAt: null }));
    c.undo()!();
    const now = guy.item(id)!;
    expect([now.due ?? null, now.remind ?? null, now.stock ?? null, !!now.urgent]).toEqual([null, null, null, false]);

    const d = putBack(guy, id);
    d.write(() => guy.updateItem(id, { due: '2030-01-02' }));
    d.write(() => guy.updateItem(id, { due: null }));
    expect(d.undo()).toBeNull();
  });

  it('leaves alone what was changed again since', async () => {
    const { guy, hila } = await couple({ lists: [{ name: 'To do' }] });
    const l = guy.lists().find((x) => x.name === 'To do')!.id;
    const id = guy.addItem(l, { title: 'Paint the hall' });
    const c = putBack(guy, id);
    c.write(() => guy.updateItem(id, { due: '2030-01-02' }));
    c.write(() => guy.updateItem(id, { remind: 0 }));
    sync(guy, hila);
    hila.updateItem(id, { due: '2030-05-05' });
    sync(guy, hila);
    c.undo()!();
    expect(guy.item(id)?.due).toBe('2030-05-05');
    expect(guy.item(id)?.remind ?? null).toBeNull();
  });

  it('made private, then put back: my person sees it again', async () => {
    const { guy, hila } = await couple({ lists: [{ name: 'To do' }] });
    const l = guy.lists().find((x) => x.name === 'To do')!.id;
    const id = guy.addItem(l, { title: 'Paint the hall' });
    sync(guy, hila);
    const c = putBack(guy, id);
    c.write(() => setItemVis(guy, id, 'private'));
    sync(guy, hila);
    expect(hila.item(id)).toBeUndefined();
    c.undo()!();
    sync(guy, hila);
    expect(hila.item(id)?.title).toBe('Paint the hall');
  });
});
