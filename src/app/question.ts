import type { Hub } from '../core/hub';
import type { Member } from '../core/model';
import { faceOf } from './labels';
import { notifyMembers, type NotePayload, type Runtime } from './runtime';

/**
 * The week's question between us: when one of us answers, the other hears it. What they hear
 * depends on them: having answered too, my words; not yet, only that I did (my answer opens to
 * them once theirs is in).
 */

/** A push must stay small: an answer is cut to this. */
const SAID_MAX = 400;
const clip = (s: string) => (s.length > SAID_MAX ? `${s.slice(0, SAID_MAX - 1).trimEnd()}…` : s);

/** Answered first, the other is told; still to answer, they're asked. The same words in the push and in the app. */
export function answeredNote(hub: Hub, week: string, from: Member, to: Member): NotePayload | null {
  const said = hub.answerOf(week, from.id);
  if (!said) return null;
  const theirs = hub.answerOf(week, to.id);
  return {
    kind: 'answer',
    from: from.id,
    face: faceOf(from),
    title: `${from.name} answered`,
    body: theirs ? clip(said.text) : `Answer to reveal ${from.name}’s answer`,
    url: '/',
    tag: `a-${week}`,
  };
}

/** Does my person want to hear about the week's question (Settings → Notifications)? */
export const wantsQuestionAlert = (to: Member | undefined): to is Member => !!to && to.questionAlerts !== false;

/**
 * I answered (for the first time): my person hears it. Called once the toast's Undo has had its
 * moment (its onExpire), so an answer taken back is never told; checked again here all the same.
 */
export function notifyAnswered(rt: Runtime, hub: Hub, week: string): void {
  const me = hub.me();
  const to = hub.partner();
  if (!me || !wantsQuestionAlert(to) || !hub.answerOf(week, hub.meId)) return;
  const note = answeredNote(hub, week, me, to);
  if (note) void notifyMembers(rt, [to.id], note);
}
