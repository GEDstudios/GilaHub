import { describe, expect, it } from 'vitest';
import { askAbout, questionIndex, questionOf, QUESTIONS, thisWeek, weekNumber, weekOf } from '../../src/smart/questions';
import { couple, person, sync } from './_helpers';

describe('the bank', () => {
  it('is big, has no question twice, and every one reads about the other by name or about us', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(300);
    expect(new Set(QUESTIONS).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) {
      // No stray placeholders, and nothing that guesses at the other's pronouns.
      expect(q.replace(/\{them\}/g, ''), q).not.toMatch(/[{}]/);
      expect(q, q).not.toMatch(/\b(he|she|him|her|his|hers)\b/i);
      // Open, never "which of us…": a question we both know the answer to reveals nothing.
      expect(q, q).not.toMatch(/\bwhich of us\b|^who’s\b|, who\b|\bwho (wins|packs)\b/i);
    }
  });

  it('takes turns between the kinds: the first four are light, deep, remembering, random', () => {
    expect(QUESTIONS.slice(0, 4)).toEqual([
      'What’s the first thing you noticed about {them}?',
      'When did you first feel at home with {them}?',
      'What’s your favourite memory of us from this year so far?',
      'If we swapped bodies for a day, what’s the first thing you’d do as {them}?',
    ]);
    // …then guessing what the other would say, romantic, this week, and plans.
    expect(QUESTIONS.slice(4, 8)).toEqual(['What would {them} say is your best quality?', 'What’s the most attractive thing {them} does without noticing?', 'What was the best moment with {them} this week?', 'Where do you think our next vacation should be?']);
  });

  it('each of us reads it about the other', () => {
    expect(askAbout('What does {them} do that always makes you laugh?', 'Hila')).toBe('What does Hila do that always makes you laugh?');
  });
});

describe('the week', () => {
  it('runs Sunday to Saturday for both of us, and picks the same question all week', () => {
    expect(weekOf('2026-12-13')).toBe('2026-12-13');
    expect(weekOf('2026-12-19')).toBe('2026-12-13');
    expect(weekOf('2026-12-20')).toBe('2026-12-20');
    expect(weekNumber('2026-12-16')).toBe(0);
    expect(weekNumber('2026-12-20')).toBe(1);
    expect(questionOf('2026-12-13')).toBe(QUESTIONS[0]);
    expect(questionOf('2026-12-16')).toBe(QUESTIONS[0]);
    expect(questionOf('2026-12-20')).toBe(QUESTIONS[1]);
    expect(thisWeek(new Date(2026, 11, 17, 23, 0))).toBe('2026-12-13');
  });

  it('comes round again only after the whole bank, and another one is a different question', () => {
    const weeks = Array.from({ length: QUESTIONS.length }, (_, k) => questionIndex(`2026-12-13`) + k);
    expect(new Set(weeks.map((i) => i % QUESTIONS.length)).size).toBe(QUESTIONS.length);
    expect(questionOf('2026-12-13', 1)).not.toBe(questionOf('2026-12-13'));
    // Before the first week still lands in the bank.
    expect(QUESTIONS).toContain(questionOf('2026-01-04'));
  });
});

describe('answering', () => {
  const W = '2026-12-13';

  it('mine is mine; theirs is there to open once I answer, and the question stays the one answered', async () => {
    const { guy, hila } = await couple();
    expect(guy.weekQuestionForMe(W)).toBe(askAbout(QUESTIONS[0], 'Hila'));
    expect(hila.weekQuestionForMe(W)).toBe(askAbout(QUESTIONS[0], 'Guy'));
    guy.answerQuestion(W, '  Her laugh  ');
    sync(guy, hila);
    expect(hila.answerOf(W, 'guy')?.text).toBe('Her laugh');
    expect(hila.answerOf(W, 'hila')).toBeUndefined();
    expect(guy.answerOf(W, 'guy')?.question).toBe(QUESTIONS[0]);
    // Answered: no other question for this week.
    expect(hila.canSwapQuestion(W)).toBe(false);
    expect(hila.swapQuestion(W)).toBeNull();
    hila.answerQuestion(W, 'His shoes in the hall');
    sync(guy, hila);
    expect(guy.answeredWeeks()).toEqual([expect.objectContaining({ week: W, mine: expect.objectContaining({ text: 'Her laugh' }), theirs: expect.objectContaining({ text: 'His shoes in the hall' }) })]);
  });

  it('another one, for both of us, before either answers; and Undo puts it back', async () => {
    const { guy, hila } = await couple();
    const undo = guy.swapQuestion(W)!;
    sync(guy, hila);
    expect(hila.weekQuestion(W)).toBe(questionOf(W, 1));
    undo();
    sync(guy, hila);
    expect(hila.weekQuestion(W)).toBe(questionOf(W));
    // A swap from an earlier week doesn't follow into the next one.
    guy.swapQuestion(W);
    expect(guy.weekQuestion('2026-12-20')).toBe(questionOf('2026-12-20'));
  });

  it('a change keeps the first answer; Undo of the first takes it back altogether', async () => {
    const hub = await person('guy');
    hub.upsertMember('guy', { name: 'Guy', color: 'sky', createdAt: 1 });
    hub.upsertMember('hila', { name: 'Hila', color: 'pink', createdAt: 2 });
    const undoFirst = hub.answerQuestion(W, 'One')!;
    const at = hub.answerOf(W, 'guy')!.at;
    expect(hub.answerQuestion(W, 'One')).toBeNull();
    const undoChange = hub.answerQuestion(W, 'Two')!;
    expect(hub.answerOf(W, 'guy')).toMatchObject({ text: 'Two', at });
    undoChange();
    expect(hub.answerOf(W, 'guy')?.text).toBe('One');
    undoFirst();
    expect(hub.answerOf(W, 'guy')).toBeUndefined();
    expect(hub.canSwapQuestion(W)).toBe(true);
    expect(hub.answerQuestion(W, '   ')).toBeNull();
  });

  it('a backup brings answers back under the new household’s people', async () => {
    const { guy } = await couple();
    guy.answerQuestion(W, 'Her laugh');
    const data = guy.exportBackup();
    const fresh = await person('guy');
    fresh.upsertMember('guy', { name: 'Guy', color: 'sky', createdAt: 1 });
    fresh.importBackup(data);
    expect(fresh.answerOf(W, 'guy')?.text).toBe('Her laugh');
  });
});

describe('what we hear', () => {
  const W = '2026-12-13';

  it('the week’s question every day at each one’s time of day, until answered', async () => {
    const { desiredReminders } = await import('../../src/app/reminders');
    const { atLocal } = await import('../../src/core/dates');
    const { guy, hila } = await couple();
    guy.upsertMember('hila', { remindAt: '20:00' });
    sync(guy, hila);
    const now = atLocal('2026-12-13', '08:00');
    const qs = () => desiredReminders(guy, now).filter((r) => r.id.startsWith('q:'));
    // Two weeks ahead, a day at a time, one each.
    expect(qs()).toHaveLength(28);
    expect(qs().slice(0, 4).map((r) => r.id)).toEqual(['q:2026-12-13:guy', 'q:2026-12-13:hila', 'q:2026-12-14:guy', 'q:2026-12-14:hila']);
    expect(qs().find((r) => r.id === 'q:2026-12-20:guy')!.note.body).toBe(askAbout(QUESTIONS[1], 'Hila'));
    const hilas = qs().find((r) => r.id === 'q:2026-12-13:hila')!;
    expect(hilas).toMatchObject({ at: atLocal(W, '20:00'), members: ['hila'], scope: 'h' });
    expect(hilas.note).toMatchObject({ kind: 'question', title: 'Our question this week', body: askAbout(QUESTIONS[0], 'Guy') });
    expect(qs().find((r) => r.id === 'q:2026-12-13:guy')!.at).toBe(atLocal(W, '09:00'));
    expect(qs().find((r) => r.id === 'q:2026-12-14:hila')!.note.title).toBe('Our question is waiting for you');
    // Answered: not asked again that week (next week's still comes), and the other hears there's an answer waiting.
    guy.answerQuestion(W, 'Her laugh');
    expect(qs().some((r) => r.members.includes('guy') && r.id < 'q:2026-12-20')).toBe(false);
    expect(qs().some((r) => r.id === 'q:2026-12-20:guy')).toBe(true);
    expect(qs().find((r) => r.id === 'q:2026-12-14:hila')!.note.title).toBe('Answer to reveal Guy’s answer');
    expect(qs().find((r) => r.id === 'q:2026-12-20:hila')!.note.title).toBe('Our question this week');
    guy.upsertMember('hila', { questionAlerts: false });
    expect(qs().some((r) => r.members.includes('hila'))).toBe(false);
  });

  it('nothing while I’m on my own', async () => {
    const { desiredReminders } = await import('../../src/app/reminders');
    const hub = await person('guy');
    hub.upsertMember('guy', { name: 'Guy', color: 'sky', createdAt: 1 });
    expect(desiredReminders(hub).filter((r) => r.id.startsWith('q:'))).toEqual([]);
  });

  it('their answer: only that they answered until mine is in, then their words', async () => {
    const { answeredNote } = await import('../../src/app/question');
    const { guy, hila } = await couple();
    hila.answerQuestion(W, 'Your terrible puns');
    sync(guy, hila);
    const me = guy.member('guy')!;
    const them = guy.member('hila')!;
    expect(answeredNote(guy, W, them, me)).toMatchObject({ kind: 'answer', from: 'hila', title: 'Hila answered', body: 'Answer to reveal Hila’s answer' });
    guy.answerQuestion(W, 'Her laugh');
    expect(answeredNote(guy, W, them, me)?.body).toBe('Your terrible puns');
    expect(answeredNote(guy, '2026-12-20', them, me)).toBeNull();
  });
});
