import { describe, expect, it } from 'vitest';
import { addDays, today } from '../../src/core/dates';
import { dueMatches, parseSearch, runQuery } from '../../src/app/query';
import { person } from './_helpers';

describe('Search words and filters', () => {
  it('reads #tags, urgent, due words and the rest as words', async () => {
    const guy = await person('guy');
    const work = guy.createTag('Work')!;
    const { query, parts } = parseSearch(guy, '#wo urgent this week report');
    expect(query).toEqual({ tags: [work], urgent: true, due: 'thisweek', text: 'report' });
    expect(parts.map((p) => p.label)).toEqual(['#Work', 'Urgent', 'This week']);
    expect(parseSearch(guy, 'next week').query.due).toBe('nextweek');
    expect(parseSearch(guy, 'no date mine').query).toEqual({ due: 'nodate', side: 'mine' });
  });

  it('finds by tag, folder (and inside), due window and urgency, together', async () => {
    const guy = await person('guy');
    const home = guy.createList({ name: 'Home' });
    const kitchen = guy.createList({ name: 'Kitchen', parentId: home });
    const other = guy.createList({ name: 'Work' });
    const fix = guy.createTag('Fix')!;
    const ref = today();
    const a = guy.addItem(kitchen, { title: 'Fix the tap', due: addDays(ref, 1), urgent: true });
    guy.setTags(a, [fix]);
    const b = guy.addItem(home, { title: 'Fix the door', due: addDays(ref, 20) });
    guy.setTags(b, [fix]);
    const c = guy.addItem(other, { title: 'Fix the report', due: addDays(ref, 1) });
    guy.setTags(c, [fix]);
    const titles = (q: Parameters<typeof runQuery>[1]) => runQuery(guy, q, ref).map((i) => i.title).sort();
    expect(titles({ tags: [fix], listId: home })).toEqual(['Fix the door', 'Fix the tap']);
    expect(titles({ tags: [fix], due: 'next7' })).toEqual(['Fix the report', 'Fix the tap']);
    expect(titles({ urgent: true })).toEqual(['Fix the tap']);
    expect(titles({ text: 'fix door' })).toEqual(['Fix the door']);
    guy.toggle(a);
    expect(titles({ urgent: true })).toEqual([]);
    expect(titles({ urgent: true, done: true })).toEqual(['Fix the tap']);
  });

  it('forgives typos: the close matches come apart from what matches as written', async () => {
    const guy = await person('guy');
    const home = guy.createList({ name: 'Home' });
    guy.createTag('Groceries');
    guy.addItem(home, { title: 'Buy tomatoes', urgent: true });
    guy.addItem(home, { title: 'Call the dentist', notes: 'ask about the retainer' });
    guy.addItem(home, { title: 'Fix the door' });
    guy.addItem(home, { title: 'לקנות עגבניות' });
    const found = (q: string) => guy.search(q).map((i) => i.title);
    const near = (q: string) => guy.search(q, 40, true).map((i) => i.title);
    // As written: only what has it. A letter swapped, missing, extra or wrong: a close match.
    expect(found('tomtao')).toEqual([]);
    expect(near('tomtao')).toEqual(['Buy tomatoes']);
    expect(near('dentst')).toEqual(['Call the dentist']);
    expect(near('denttist')).toEqual(['Call the dentist']);
    expect(near('dantist')).toEqual(['Call the dentist']);
    expect(near('עגבנעות')).toEqual(['לקנות עגבניות']);
    // In the note too, and the words in any order.
    expect(near('retaner')).toEqual(['Call the dentist']);
    expect(found('door fix')).toEqual([]);
    expect(near('door fix')).toEqual(['Fix the door']);
    // What's found as written isn't also a close match; short words and far ones aren't guessed at.
    expect(found('dentist')).toEqual(['Call the dentist']);
    expect(near('dentist')).toEqual([]);
    expect(near('fox')).toEqual([]);
    expect(near('window')).toEqual([]);
    // With filters: the same split. A saved list keeps to what's written (near is asked for).
    const titles = (q: string, n = false) => runQuery(guy, parseSearch(guy, q).query, today(), n).map((i) => i.title);
    expect(titles('urgent tomatos')).toEqual([]);
    expect(titles('urgent tomatos', true)).toEqual(['Buy tomatoes']);
    expect(titles('urgent tomato', true)).toEqual([]);
    expect(titles('urgent', true)).toEqual([]);
    // A tag a typo away.
    expect(parseSearch(guy, '#grocries').parts.map((p) => p.label)).toEqual(['#Groceries']);
  });

  it('weeks follow my week start', () => {
    // Thu 26 Nov 2026; week from Sunday: this week ends Sat 28, next week is 29 Nov – 5 Dec.
    const it = (due: string) => ({ due }) as never;
    expect(dueMatches(it('2026-11-28'), 'thisweek', '2026-11-26', 0)).toBe(true);
    expect(dueMatches(it('2026-11-29'), 'thisweek', '2026-11-26', 0)).toBe(false);
    expect(dueMatches(it('2026-11-29'), 'nextweek', '2026-11-26', 0)).toBe(true);
    expect(dueMatches(it('2026-12-05'), 'nextweek', '2026-11-26', 0)).toBe(true);
    expect(dueMatches(it('2026-12-06'), 'nextweek', '2026-11-26', 0)).toBe(false);
    expect(dueMatches(it('2026-11-25'), 'overdue', '2026-11-26', 0)).toBe(true);
  });

  it('sorts by due date, or by when each was created (newest or oldest first); done ones last', async () => {
    const guy = await person('guy');
    const home = guy.createList({ name: 'Home' });
    const ref = today();
    const made = (title: string, at: number, due?: string) => {
      const id = guy.addItem(home, { title, due });
      guy.updateItem(id, { createdAt: at });
      return id;
    };
    made('First written', 1000, addDays(ref, 5));
    made('Second written', 2000);
    made('Third written', 3000, addDays(ref, 1));
    guy.toggle(made('Done one', 4000));
    const order = (q: Parameters<typeof runQuery>[1]) => runQuery(guy, { done: true, ...q }, ref).map((i) => i.title);
    expect(order({})).toEqual(['Third written', 'First written', 'Second written', 'Done one']);
    expect(order({ sort: 'newest' })).toEqual(['Third written', 'Second written', 'First written', 'Done one']);
    expect(order({ sort: 'oldest' })).toEqual(['First written', 'Second written', 'Third written', 'Done one']);
  });
});
