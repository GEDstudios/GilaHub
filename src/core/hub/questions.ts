import type { Answer } from '../model';
import { askAbout, questionOf } from '../../smart/questions';
import { Hub, type Undo } from './base';

/**
 * Our question of the week (smart/questions.ts picks it): each of us answers, and the other's
 * answer opens to whoever has answered too.
 */

declare module './base' {
  interface Hub {
    /** The week's question, with {them} for the other's name: the one already answered, else the bank's (after any "another one"). */
    weekQuestion(week: string): string;

    /** The week's question as I read it: about my person, by name. */
    weekQuestionForMe(week: string): string;

    /** Someone's answer to a week's question. */
    answerOf(week: string, member: string | null | undefined): Answer | undefined;

    /** Answer the week's question, or change my answer. Returns the way back (nothing to undo when nothing changed). */
    answerQuestion(week: string, text: string): Undo | null;

    /** May we ask for another question this week? Only while neither of us has answered. */
    canSwapQuestion(week: string): boolean;

    /** Another question for this week (both of us see the new one). */
    swapQuestion(week: string): Undo | null;

    /** The weeks either of us has answered, newest first, each with both answers (mine, theirs). */
    answeredWeeks(): Array<{ week: string; question: string; mine?: Answer; theirs?: Answer }>;
  }
}

const answerId = (week: string, member: string) => `${week}.${member}`;

/** How many "another one"s this week has had (a swap for an earlier week no longer counts). */
function swapsOf(hub: Hub, week: string): number {
  const [w, n] = (hub.settings()?.questionSwap ?? '').split(':');
  return w === week ? Number(n) || 0 : 0;
}

Hub.prototype.answerOf = function (this: Hub, week: string, member: string | null | undefined): Answer | undefined {
  if (!member) return undefined;
  const a = this.store.get('answer', answerId(week, member));
  return a && a.text ? a : undefined;
};

Hub.prototype.weekQuestion = function (this: Hub, week: string): string {
  // Once one of us has answered, the question stays the one that was answered.
  const said = this.members()
    .map((m) => this.answerOf(week, m.id))
    .filter((a): a is Answer => !!a)
    .sort((a, b) => a.at - b.at)[0];
  return said?.question ?? questionOf(week, swapsOf(this, week));
};

Hub.prototype.weekQuestionForMe = function (this: Hub, week: string): string {
  return askAbout(this.weekQuestion(week), this.partner()?.name ?? 'your person');
};

Hub.prototype.answerQuestion = function (this: Hub, week: string, text: string): Undo | null {
  const t = text.trim();
  if (!t) return null;
  const id = answerId(week, this.meId);
  const was = this.answerOf(week, this.meId);
  if (was?.text === t) return null;
  if (was) {
    const before = { text: was.text, editedAt: was.editedAt ?? null };
    this.store.mutate('answer', id, { text: t, editedAt: Date.now() });
    return () => this.store.mutate('answer', id, before);
  }
  this.store.mutate('answer', id, { week, by: this.meId, question: this.weekQuestion(week), text: t, at: Date.now(), editedAt: null, deleted: false });
  // Taking a first answer back leaves it unanswered (and the question free to change again).
  return () => this.store.mutate('answer', id, { text: '', deleted: true });
};

Hub.prototype.canSwapQuestion = function (this: Hub, week: string): boolean {
  return !this.members().some((m) => this.answerOf(week, m.id));
};

Hub.prototype.swapQuestion = function (this: Hub, week: string): Undo | null {
  if (!this.canSwapQuestion(week)) return null;
  const was = this.settings()?.questionSwap ?? null;
  this.store.mutate('settings', 'house', { questionSwap: `${week}:${swapsOf(this, week) + 1}` });
  return () => this.store.mutate('settings', 'house', { questionSwap: was });
};

Hub.prototype.answeredWeeks = function (this: Hub) {
  const them = this.partner()?.id;
  const weeks = new Set(
    this.store
      .all('answer')
      .filter((a) => a.text)
      .map((a) => a.week),
  );
  return [...weeks]
    .sort((a, b) => (a < b ? 1 : -1))
    .map((week) => ({ week, question: this.weekQuestion(week), mine: this.answerOf(week, this.meId), theirs: this.answerOf(week, them) }));
};
