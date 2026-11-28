import { describe, expect, it } from 'vitest';
import { checkForUpdate, type RegistrationLike, type WorkerLike } from '../../src/app/update';

/** A fake new worker that moves through the states it's given, one tick apart. */
function worker(states: string[]): WorkerLike {
  const fns = new Set<() => void>();
  const w: WorkerLike = {
    state: 'installing',
    addEventListener: (_t, fn) => fns.add(fn),
    removeEventListener: (_t, fn) => fns.delete(fn),
  };
  let i = 0;
  const next = () => {
    if (i >= states.length) return;
    w.state = states[i++];
    fns.forEach((fn) => fn());
    setTimeout(next, 1);
  };
  setTimeout(next, 1);
  return w;
}

const reg = (over: Partial<RegistrationLike> = {}): RegistrationLike => ({ update: async () => undefined, installing: null, waiting: null, ...over });

describe('Check for updates says what it found, and never reloads', () => {
  const env = (r: RegistrationLike | null, more: Partial<Parameters<typeof checkForUpdate>[0]> = {}) => ({
    online: true,
    alreadyReady: false,
    registration: async () => r,
    waitMs: 200,
    ...more,
  });

  it('up to date when the worker finds nothing new', async () => {
    let asked = 0;
    expect(await checkForUpdate(env(reg({ update: async () => void asked++ })))).toBe('current');
    expect(asked).toBe(1);
  });

  it('up to date when no worker controls the page (it came from the network)', async () => {
    expect(await checkForUpdate(env(null))).toBe('current');
  });

  it('ready once a found update activates', async () => {
    expect(await checkForUpdate(env(reg({ installing: worker(['installed', 'activating', 'activated']) })))).toBe('ready');
  });

  it('ready when one already took over this session, without asking again', async () => {
    let asked = 0;
    expect(await checkForUpdate(env(reg({ update: async () => void asked++ }), { alreadyReady: true }))).toBe('ready');
    expect(asked).toBe(0);
  });

  it('ready if the new one is still on its way when time runs out', async () => {
    expect(await checkForUpdate(env(reg({ waiting: worker([]) }), { waitMs: 20 }))).toBe('ready');
  });

  it('offline, failed, and a broken update', async () => {
    expect(await checkForUpdate(env(reg(), { online: false }))).toBe('offline');
    expect(await checkForUpdate(env(reg({ update: () => Promise.reject(new Error('net')) })))).toBe('failed');
    expect(await checkForUpdate(env(reg({ installing: worker(['redundant']) })))).toBe('failed');
  });
});

describe('is this page an old build? the server decides, not the worker', () => {
  it('the newest page is never told to refresh, even while the worker is a build behind', async () => {
    const { pageState } = await import('../../src/app/update');
    // The page updated first (several deploys close together): the worker doesn't know its code yet.
    expect(pageState('new', 'new', { has: false, build: 'old' }, true)).toEqual({ state: 'current', nudge: true });
    // Both in step.
    expect(pageState('new', 'new', { has: true, build: 'new' }, true)).toEqual({ state: 'current', nudge: false });
    // A worker from before it could say its build.
    expect(pageState('new', 'new', { has: false }, true)).toEqual({ state: 'current', nudge: false });
  });

  it('an old page is told to refresh once the worker that serves it is the new build', async () => {
    const { pageState } = await import('../../src/app/update');
    expect(pageState('old', 'new', { has: false, build: 'new' }, true).state).toBe('stale');
    // Not yet: a refresh would only bring the old page back, so the worker is updated first.
    expect(pageState('old', 'new', { has: true, build: 'old' }, true)).toEqual({ state: 'wait', nudge: true });
    // No worker in charge: the page comes from the network, a refresh gets the new one.
    expect(pageState('old', 'new', null, false).state).toBe('stale');
  });

  it('offline, a worker that does not know this page means it is old; otherwise nothing is claimed', async () => {
    const { pageState } = await import('../../src/app/update');
    expect(pageState('old', null, { has: false, build: 'new' }, true).state).toBe('stale');
    expect(pageState('new', null, { has: true, build: 'new' }, true).state).toBe('unknown');
    expect(pageState('new', null, null, true).state).toBe('unknown');
  });
});
