import { afterEach, describe, expect, it, vi } from 'vitest';
import { addLetter, offerOf } from '../../src/app/mail';
import { applyPrefs } from '../../src/app/prefs';
import type { Runtime } from '../../src/app/runtime';
import { newKeyMaterial } from '../../src/core/crypto';
import type { Hub } from '../../src/core/hub';
import { makeBox, openLetter, type Letter, type SealedLetter } from '../../src/core/mail';
import { newSession } from '../../src/core/session';
import { addressOf, readMessage } from '../../src/smart/message';
import { parseQuickAdd } from '../../src/smart/parse';
import { ask, askAll, confirmed, named, tapOf, understood, type Offered } from '../../worker/chat';
import { markOf, sealLetter, signedByMeta } from '../../worker/mailbox';
import { couple, listNamed } from './_helpers';

/** Wednesday, 25 November 2026, 14:00. */
const now = new Date(2026, 10, 25, 14, 0);
const ctx = { now };
const at = now.getTime();

describe('days and times said in Hebrew', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['להתקשר לאינסטלטור מחר ב-10', { title: 'להתקשר לאינסטלטור', due: '2026-11-26', dueTime: '10:00' }],
    ['לאסוף חבילה בשמונה וחצי', { title: 'לאסוף חבילה', due: '2026-11-26', dueTime: '08:30' }],
    ['לאסוף חבילה בשמונה וחצי בערב', { title: 'לאסוף חבילה', due: '2026-11-25', dueTime: '20:30' }],
    ['תור לרופא ב-15 לחודש', { title: 'תור לרופא', due: '2026-12-15' }],
    ['להוציא כביסה בעוד 20 דקות', { title: 'להוציא כביסה', due: '2026-11-25', dueTime: '14:20' }],
    ['take the laundry out in 20 minutes', { title: 'take the laundry out', due: '2026-11-25', dueTime: '14:20' }],
    ['פגישה 3.1 בשעה 16:30', { title: 'פגישה', due: '2027-01-03', dueTime: '16:30' }],
  ];
  for (const [said, want] of cases) it(said, () => expect(parseQuickAdd(said, ctx)).toMatchObject(want));

  it('an amount after ב is not an hour', () => {
    const p = parseQuickAdd('מחר לקנות מתנה ב-50 שקל', ctx);
    expect(p.dueTime).toBeUndefined();
    expect(p.title).toContain('50 שקל');
    expect(parseQuickAdd('חלב ב-10', ctx).dueTime).toBeUndefined();
  });
});

describe('a message', () => {
  const folders = [
    { id: 'shop', name: 'Shopping' },
    { id: 'kniyot', name: 'קניות' },
  ];
  it('is one thing, or a few', () => {
    const titles = (s: string) => readMessage(s, ctx).map((p) => p.title);
    expect(titles('milk, eggs, brown bread')).toEqual(['milk', 'eggs', 'brown bread']);
    expect(titles('- milk\n- eggs')).toEqual(['milk', 'eggs']);
    expect(titles('call the bank about the loan, they close early')).toHaveLength(1);
    expect(readMessage('חלב, ביצים מחר', ctx).map((p) => [p.title, p.due])).toEqual([
      ['חלב', '2026-11-26'],
      ['ביצים', '2026-11-26'],
    ]);
  });
  it('names a folder in either language, or only me', () => {
    expect(addressOf('shopping: milk, eggs', folders)).toEqual({ id: 'shop', rest: 'milk, eggs' });
    expect(addressOf('Add to shopping - milk', folders)).toEqual({ id: 'shop', rest: 'milk' });
    expect(addressOf('קניות: חלב, ביצים', folders)).toEqual({ id: 'kniyot', rest: 'חלב, ביצים' });
    expect(addressOf('לקניות: חלב', folders)).toEqual({ id: 'kniyot', rest: 'חלב' });
    expect(addressOf('milk #shopping', folders)).toEqual({ id: 'shop', rest: 'milk' });
    expect(addressOf('פרטי: מתנה להילה', folders)).toEqual({ id: 'me', rest: 'מתנה להילה' });
    expect(addressOf('call dana at 10:30', folders)).toBeNull();
    expect(addressOf('Dana: call her back', folders)).toBeNull();
  });
});

describe('the mailbox', () => {
  it('only the box’s own key opens a letter, in its own household and scope', async () => {
    const key = newKeyMaterial();
    const box = await makeBox(key, 'house', 'h');
    const sealed = await sealLetter(box.pub, { text: 'חלב', at }, 'house|h|mail');
    expect(sealed).not.toContain('חלב');
    expect(await openLetter(key, 'house', box, sealed)).toEqual({ text: 'חלב', at });
    await expect(openLetter(newKeyMaterial(), 'house', box, sealed)).rejects.toThrow();
    await expect(openLetter(key, 'other', box, sealed)).rejects.toThrow();
    const elsewhere = await sealLetter(box.pub, { text: 'x', at }, 'house|p:guy|mail');
    await expect(openLetter(key, 'house', box, elsewhere)).rejects.toThrow();
  });
  it('takes only what Meta signed', async () => {
    const body = new TextEncoder().encode('{"a":1}');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('s3cret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hex = Buffer.from(await crypto.subtle.sign('HMAC', key, body)).toString('hex');
    expect(await signedByMeta('s3cret', body.buffer as ArrayBuffer, `sha256=${hex}`)).toBe(true);
    expect(await signedByMeta('other', body.buffer as ArrayBuffer, `sha256=${hex}`)).toBe(false);
    expect(await signedByMeta('s3cret', body.buffer as ArrayBuffer, null)).toBe(false);
    expect(await markOf('s3cret', '972500000000')).not.toContain('972');
  });
});

describe('what the contact says', () => {
  const offer: Offered[] = [
    { id: 'a', name: 'Shopping' },
    { id: 'b', name: 'A folder with a very long name indeed, one' },
    { id: 'c', name: 'A folder with a very long name indeed, two' },
    { id: 'd', name: 'מתנות', private: true },
  ];
  type Buttons = { interactive: { action: { buttons: Array<{ reply: { id: string; title: string } }> } } };
  type Rows = { interactive: { action: { button: string; sections: Array<{ title: string; rows: Array<{ id: string; title: string }> }> } } };
  const letter = 'abcdefghij012345';
  const buttons = (o: Offered[], last: string | null = null, lang: 'en' | 'he' = 'en') => (ask(letter, o, last, lang) as unknown as Buttons).interactive.action.buttons.map((b) => b.reply);

  it('asks with the folder used last, Only me, and the rest behind More', () => {
    expect(buttons(offer, 'd').map((b) => b.title)).toEqual(['🔒 מתנות', '🔒 Only me', 'More…']);
    expect(buttons(offer, null, 'he').map((b) => b.title)).toEqual(['Shopping', '🔒 רק אני', 'עוד…']);
    expect(buttons([]).map((b) => b.title)).toEqual(['Both of us', '🔒 Only me']);
    expect(buttons(offer.slice(0, 2)).map((b) => tapOf(b.id)?.to)).toEqual(['a', 'b', 'me']);
  });
  it('stays inside WhatsApp’s limits, with no two alike', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `f${i}`, name: `🏡 A folder with a very long name ${i}`, private: true }));
    const { button, sections } = (askAll(letter, many, 'en') as unknown as Rows).interactive.action;
    expect(button.length).toBeLessThanOrEqual(20);
    expect(sections[0].rows).toHaveLength(10);
    expect(new Set(sections[0].rows.map((r) => r.title)).size).toBe(10);
    for (const r of sections[0].rows) expect(r.title.length).toBeLessThanOrEqual(24);
    for (const b of buttons(many.slice(0, 2))) expect(b.title.length).toBeLessThanOrEqual(20);
  });
  it('says back the day and time, on their clock, in the language they wrote', () => {
    const sent = Date.UTC(2026, 10, 25, 23, 30); // 01:30 on the 26th in Jerusalem
    const how = { tz: 'Asia/Jerusalem' };
    expect(understood('call mum tomorrow at 10', sent, how, 'en')).toBe('tomorrow, 10:00');
    expect(parseQuickAdd('call mum tomorrow', { now: new Date(2026, 10, 26, 1, 30) }).due).toBe('2026-11-27');
    expect(understood('חלב, ביצים מחר', sent, how, 'he')).toBe('2 דברים · מחר');
    expect(understood('call mum tomorrow at 15:00', sent, { ...how, h24: false }, 'en')).toBe('tomorrow, 3 pm');
    expect(understood('milk', sent, how, 'en')).toBe('');
    const to = named('מתנות: שרשרת', offer, 'he')!;
    expect(confirmed(to.place, '')).toBe('✓ 🔒 מתנות');
  });
});

describe('adding what was sent', () => {
  afterEach(() => vi.unstubAllGlobals());
  const letterOf = (from: string, over: Partial<SealedLetter> = {}): SealedLetter => ({ id: 'L1L2L3L4L5L6L7L8', k: 'h', c: '', from, folder: null, ...over });
  const phone = (hub: Hub): Runtime => ({ hub, store: hub.store, session: { ...newSession(), memberId: hub.meId }, relay: false, sync: null }) as unknown as Runtime;
  const said = (text: string): Letter => ({ text, at });
  const setup = () => couple({ lists: [{ name: 'Shopping' }, { name: 'Gifts', visibility: 'private' }] }, { lists: [{ name: 'Hers', visibility: 'private' }] });

  it('goes to the folder picked, with its day, as from whoever wrote it', async () => {
    const { guy } = await setup();
    const shop = listNamed(guy, 'Shopping');
    const out = addLetter(phone(guy), letterOf('hila', { folder: shop.id }), said('milk, eggs tomorrow'))!;
    expect(out.map((x) => x.title)).toEqual(['milk', 'eggs']);
    const milk = guy.item(out[0].id)!;
    expect(milk).toMatchObject({ listId: shop.id, due: '2026-11-26', createdBy: 'hila' });
  });

  it('added by two devices, or twice, it’s there once', async () => {
    const { guy } = await setup();
    const l = letterOf('guy', { folder: listNamed(guy, 'Shopping').id });
    const first = addLetter(phone(guy), l, said('milk'))!;
    expect(addLetter(phone(guy), l, said('milk'))).toEqual([]);
    guy.delete(first[0].id);
    expect(addLetter(phone(guy), l, said('milk'))).toEqual([]);
    expect(guy.item(first[0].id)).toBeUndefined();
  });

  it('only me: my own To-Do, and nothing in it asks anyone', async () => {
    const { guy } = await setup();
    const out = addLetter(phone(guy), letterOf('guy', { k: 'p:guy' }), said('ring for @Hila'))!;
    const it = guy.item(out[0].id)!;
    expect(guy.list(it.listId)?.visibility).toBe('private');
    expect(it.assignee ?? null).toBeNull();
    expect(it.title).toBe('ring for @Hila');
    for (const e of guy.store.pendingOutbox()) if (JSON.stringify(e.op).includes(it.id)) expect(e.s).toBe('p:guy');
  });

  it('only me stays only mine, whatever the folder has become since', async () => {
    const { guy } = await setup();
    const out = addLetter(phone(guy), letterOf('guy', { k: 'p:guy', folder: listNamed(guy, 'Shopping').id }), said('ring'))!;
    expect(guy.list(guy.item(out[0].id)!.listId)?.visibility).toBe('private');
  });

  it('a folder of theirs that isn’t here is left for a device of theirs', async () => {
    const { guy, hila } = await setup();
    expect(addLetter(phone(guy), letterOf('hila', { folder: listNamed(hila, 'Hers').id }), said('x'))).toBeNull();
  });

  it('what the contact is told: the folders picked, and nothing else of ours', async () => {
    const { guy } = await setup();
    const g = listNamed(guy, 'Gifts');
    applyPrefs({ whatsapp: { folders: [g.id, 'gone'] } });
    expect(offerOf(guy)).toMatchObject({ name: 'Guy', folders: [{ id: g.id, name: 'Gifts', private: true }] });
    applyPrefs({ whatsapp: null });
    expect(offerOf(guy).folders).toEqual([]);
  });
});
