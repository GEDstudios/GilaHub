import { describe, expect, it } from 'vitest';
import { person, sync } from './_helpers';

/**
 * Taking back a device's last run of changes (Claude's, from Settings → Devices, or its own
 * undo_last_run): only what it wrote, only what nobody has changed since, all at once, undoable.
 */
describe('one device’s last run', () => {
  it('takes back what Claude made, changed and deleted, and keeps what my person did since', async () => {
    const guy = await person('guy');
    const hila = await person('hila');
    const claude = await person('guy', { device: 'claude' });
    const home = guy.createList({ name: 'Home' });
    const tap = guy.add(home, { title: 'Fix the tap' }).id;
    const bins = guy.add(home, { title: 'Bins' }).id;
    // How things stood before Claude: what the log said then (core/replay.ts reads it from the relay).
    const past = await person('guy', { device: 'past' });
    sync(guy, hila, claude, past);

    const made = claude.add(home, { title: 'Call the plumber' }).id;
    claude.updateItem(tap, { title: 'Fix the TAP', notes: 'wrong', urgent: true });
    claude.delete(bins);
    const box = claude.createList({ name: 'Boxes' });
    sync(guy, hila, claude);
    // Hila, meanwhile, writes the same task's notes: hers stand.
    hila.updateItem(tap, { notes: 'washer is under the sink' });
    sync(guy, hila, claude);

    const run = guy.lastRun(['claude'])!;
    expect(run.names.map((n) => n.name).sort()).toEqual(['Bins', 'Boxes', 'Call the plumber', 'Fix the TAP']);
    const { n, undo } = guy.revertRun(past.store, run, ['claude']);
    expect(n).toBeGreaterThanOrEqual(4);
    expect(guy.item(made)).toBeUndefined();
    expect(guy.list(box)).toBeUndefined();
    expect(guy.item(bins)?.title).toBe('Bins');
    expect(guy.item(tap)).toMatchObject({ title: 'Fix the tap', urgent: false, notes: 'washer is under the sink' });
    sync(guy, hila, claude);
    expect(hila.item(tap)?.title).toBe('Fix the tap');

    undo();
    expect(guy.item(made)?.title).toBe('Call the plumber');
    expect(guy.item(tap)?.title).toBe('Fix the TAP');
  });

  it('a run ends where Claude was quiet: only the last one is taken back', async () => {
    const guy = await person('guy');
    const claude = await person('guy', { device: 'claude' });
    const home = guy.createList({ name: 'Home' });
    sync(guy, claude);
    claude.add(home, { title: 'Earlier' });
    sync(guy, claude);
    // Twenty minutes on (the clock's wall time is what a run is measured by).
    const later = Date.now() + 20 * 60_000;
    const real = Date.now;
    Date.now = () => later;
    try {
      claude.add(home, { title: 'Later' });
      sync(guy, claude);
      expect(guy.lastRun(['claude'])!.names.map((x) => x.name)).toEqual(['Later']);
    } finally {
      Date.now = real;
    }
  });

  it('after Claude took back its own run, the next run is only what it did since', async () => {
    const guy = await person('guy');
    const claude = await person('guy', { device: 'claude' });
    const past = await person('guy', { device: 'past' });
    guy.upsertMember('guy', { name: 'Guy', color: 'lilac', createdAt: 1 });
    const home = guy.createList({ name: 'Home' });
    sync(guy, claude, past);
    // A first batch of mistakes, taken back by Claude itself (signed apart: mcp/tools.ts).
    const junk = claude.add(home, { title: 'junk' }).id;
    claude.updateList(home, { name: 'JUNK' });
    claude.store.batch(() => claude.store.clock.as('claude-u', () => claude.revertRun(past.store, claude.lastRun(['claude'])!, ['claude'])));
    expect(claude.list(home)?.name).toBe('Home');
    sync(guy, claude);
    // Then more, a moment later.
    const real = Date.now;
    const t = real() + 1000;
    Date.now = () => t;
    try {
      claude.updateList(home, { name: 'MESS' });
    } finally {
      Date.now = real;
    }
    sync(guy, claude);
    const run = guy.lastRun(['claude'])!;
    expect(run.names.map((x) => x.name)).toEqual(['MESS']);
    const before = await person('guy', { device: 'b' });
    before.store.applyRemoteBatch([...claude.store.allRecords()].filter((r) => r.t === 'list').map((r) => ({ t: r.t, id: r.id, f: { ...r.v, name: 'Home' }, h: '0' })));
    guy.revertRun(before.store, run, ['claude']);
    expect(guy.list(home)?.name).toBe('Home');
    expect(guy.item(junk)).toBeUndefined();
    expect(guy.lastRun(['claude'])).toBeNull();
  });
});
