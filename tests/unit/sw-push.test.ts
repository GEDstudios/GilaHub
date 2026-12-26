import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { sealNote, type NotePayload, type Runtime } from '../../src/app/runtime';
import { IdbPersistence } from '../../src/core/db';
import { newSession, saveSession } from '../../src/core/session';
import { bundles } from '../../worker/bundle';

interface Shown {
  title: string;
  options: { tag: string; silent?: boolean; renotify?: boolean; timestamp?: number; data: { url: string }; actions?: Array<{ action: string }> };
}

const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

/** The worker as the phone runs it, with a push to give it and what it showed. */
async function phone(opts: { ua?: string; looking?: boolean; mail?: Array<{ id: string; title: string; where: string }>; page?: 'visible' | 'hidden' | 'frozen' } = {}) {
  const factory = new IDBFactory();
  const session = newSession();
  await saveSession(await IdbPersistence.open(factory), session);
  const shown: Shown[] = [];
  const posted: Array<{ notes: unknown[]; brief: { title: string } | null }> = [];
  const on: Record<string, (e: unknown) => void> = {};
  let alone = 0;
  /** An open page: it answers "there's mail", unless it's frozen. */
  const page = {
    visibilityState: opts.page === 'visible' ? 'visible' : 'hidden',
    postMessage: (_: unknown, ports: MessagePort[]) => {
      if (opts.page === 'frozen') return;
      ports[0].postMessage({ yes: true });
      ports[0].postMessage({ added: opts.mail ?? [] });
    },
  };
  const self = {
    GilaAct: { mail: async () => (alone++, opts.mail ?? []) },
    addEventListener: (name: string, f: (e: unknown) => void) => (on[name] = f),
    registration: { showNotification: async (title: string, options: Shown['options']) => void shown.push({ title, options }) },
    clients: { matchAll: async () => (opts.page ? [page] : opts.looking ? [{ visibilityState: 'visible', focused: true, postMessage: (m: (typeof posted)[number]) => posted.push(m) }] : []) },
  };
  const caches = { open: async () => ({ put: async () => {} }), match: async () => undefined };
  const source = readFileSync(resolve(__dirname, '../../src/sw/sw.js'), 'utf8').replace('__PRECACHE__', '[]').replace('__FONTS__', '{}');
  new Function('self', 'caches', 'indexedDB', 'navigator', 'importScripts', source)(self, caches, factory, { userAgent: opts.ua ?? ANDROID }, () => {});
  const push = async (notes: NotePayload[]) => {
    const sealed = await Promise.all(notes.map((n) => sealNote({ session } as Runtime, n)));
    for (const data of bundles(sealed)) {
      let done: Promise<unknown> = Promise.resolve();
      on.push({ data: { json: () => JSON.parse(data) }, waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
    }
  };
  const mail = async () => {
    let done: Promise<unknown> = Promise.resolve();
    on.push({ data: { json: () => ({ mail: 1 }) }, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  return { push, mail, shown, posted, alone: () => alone };
}

const reminder = (id: string, title: string): NotePayload => ({ title, body: 'Today · Home', url: `/i/${id}`, tag: id, kind: 'reminder', later: 'day' });
const three = [reminder('a1', 'Call the bank'), reminder('b2', 'Water the plants'), reminder('c3', 'Buy milk')];

describe('reminders that come due together', () => {
  it('are each their own notification, with its own place to go and buttons', async () => {
    const p = await phone();
    await p.push(three);
    expect(p.shown.map((n) => n.title)).toEqual(['Call the bank', 'Water the plants', 'Buy milk']);
    expect(p.shown.map((n) => n.options.tag)).toEqual(['a1', 'b2', 'c3']);
    expect(p.shown.map((n) => n.options.data.url)).toEqual(['/i/a1', '/i/b2', '/i/c3']);
    for (const n of p.shown) expect(n.options.actions?.map((a) => a.action)).toEqual(['done', 'later']);
  });

  it('sound once, and stay in order', async () => {
    const p = await phone();
    await p.push(three);
    expect(p.shown.map((n) => n.options.silent)).toEqual([false, true, true]);
    expect(p.shown.map((n) => n.options.renotify)).toEqual([true, false, false]);
    const at = p.shown.map((n) => n.options.timestamp!);
    expect(at).toEqual([...at].sort((a, b) => b - a));
  });

  it('are separate even without a tag of their own', async () => {
    const p = await phone();
    await p.push(three.map(({ tag: _tag, ...n }) => n as NotePayload));
    expect(new Set(p.shown.map((n) => n.options.tag)).size).toBe(3);
  });

  it('the same thing twice is one, the later', async () => {
    const p = await phone();
    await p.push([three[0], three[1], { ...three[0], body: 'Still to do' }]);
    expect(p.shown.map((n) => n.options.tag)).toEqual(['a1', 'b2']);
  });

  it('are separate on an iPhone too, in words alone', async () => {
    const p = await phone({ ua: IPHONE });
    await p.push(three);
    expect(p.shown.map((n) => n.title)).toEqual(['Call the bank', 'Water the plants', 'Buy milk']);
    expect(p.shown.every((n) => !n.options.actions)).toBe(true);
  });

  it('while I’m looking at the app, are one card there', async () => {
    const p = await phone({ looking: true });
    await p.push(three);
    expect(p.shown).toEqual([]);
    expect(p.posted).toHaveLength(1);
    expect(p.posted[0].brief?.title).toBe('3 things today');
    expect(p.posted[0].notes).toHaveLength(3);
  });

  it('one alone sounds as it always did', async () => {
    const p = await phone();
    await p.push([three[0]]);
    expect(p.shown).toHaveLength(1);
    expect(p.shown[0].options).toMatchObject({ silent: false, renotify: true });
  });
});

describe('something sent to our WhatsApp contact', () => {
  const milk = [{ id: 'w1', title: 'Milk', where: 'Shopping' }];

  it('is added with the app closed, and said without a sound', async () => {
    const p = await phone({ mail: milk });
    await p.mail();
    expect(p.alone()).toBe(1);
    expect(p.shown).toHaveLength(1);
    expect(p.shown[0]).toMatchObject({ title: 'Milk', options: { body: 'From WhatsApp · Shopping', silent: true, data: { url: '/i/w1' } } });
  });

  it('is left to the page I’m looking at, which says so itself', async () => {
    const p = await phone({ mail: milk, page: 'visible' });
    await p.mail();
    expect(p.alone()).toBe(0);
    expect(p.shown).toEqual([]);
  });

  it('is left to a page in the background, but one that’s frozen can’t', async () => {
    const back = await phone({ mail: milk, page: 'hidden' });
    await back.mail();
    expect([back.alone(), back.shown.map((n) => n.title)]).toEqual([0, ['Milk']]);
    const frozen = await phone({ mail: milk, page: 'frozen' });
    await frozen.mail();
    expect([frozen.alone(), frozen.shown.map((n) => n.title)]).toEqual([1, ['Milk']]);
  });
});
