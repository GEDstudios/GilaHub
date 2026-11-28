import type { Hub } from '../core/hub';
import { humanDate, humanTime, weekdayName } from '../core/dates';
import type { Assignee, RepeatRule } from '../core/model';
import { describeRule } from '../smart/recurrence';
import type { PushLog } from './runtime';

/**
 * How things are said, in one place: a person's name, who does a task, when it's due, how it
 * repeats, when it notifies. Every screen and notification words these the same way.
 */

/** A member's name, or how to refer to them when we can't see it. */
function nameOf(hub: Hub, id: string | null | undefined, fallback = 'Your person'): string {
  return (id && hub.member(id)?.name) || fallback;
}

/** My name, as my person reads it in a notification. */
export const myName = (hub: Hub): string => hub.me()?.name ?? 'Your person';

/** "Every week", "Sun & Wed", "Every month on the 1st" (without "after it's done"). */
export const ruleShort = (r: RepeatRule): string => describeRule(r, (n) => weekdayName(n)).replace(" after it's done", '');

/** How often "again until done" comes: "Every 30 min", "Every 2 hours", "Every day". */
export function againText(r: RepeatRule): string {
  if (r.type !== 'interval' || !r.mins) return ruleShort(r);
  if (r.mins % 60) return `Every ${r.mins} min`;
  return r.mins === 60 ? 'Every hour' : `Every ${r.mins / 60} hours`;
}

/** When a notification can come, before the due time. */
export const REMIND_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'When due' },
  { value: 15, label: '15 min before' },
  { value: 60, label: '1 hour before' },
  { value: 24 * 60, label: '1 day before' },
];

/** "10 min before", "At the time"… or null for no notification. */
export function remindText(v: number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return REMIND_OPTIONS.find((o) => o.value === v)?.label ?? `${v} min before`;
}

/** Who does it, as a chip says it: "Me", "Hila", "Together", "Turns · you next". */
export function whoText(hub: Hub, a: Assignee | undefined, turn?: string | null): string {
  if (!a) return 'Either of us';
  if (a === 'both') return 'Together';
  if (a === 'turns') return turn ? `Turns · ${turn === hub.meId ? 'you' : nameOf(hub, turn, '')} next` : 'Taking turns';
  return a === hub.meId ? 'Me' : nameOf(hub, a, 'Someone');
}

/** Who does it, inside a sentence: "for you", "for Hila", "together", "taking turns". */
export function whoInSentence(hub: Hub, a: Assignee): string {
  if (a === 'both') return 'together';
  if (a === 'turns') return 'taking turns';
  return a === hub.meId ? 'for you' : `for ${nameOf(hub, a, 'them')}`;
}

/**
 * A day and maybe a time. Compact (rows, chips, notifications): "Fri 4 Dec · 17:00". In a
 * sentence: "Fri 4 Dec at 17:00".
 */
export function whenText(due: string, time: string | null | undefined, ref: string, h24: boolean, style: 'compact' | 'sentence' = 'compact'): string {
  const day = humanDate(due, ref);
  if (!time) return day;
  return `${day}${style === 'sentence' ? ' at ' : ' · '}${humanTime(time, h24)}`;
}

/** A person as a small picture: their colour and their initial (a notification's face, from them). */
export const faceOf = (m: { name: string; color: string } | undefined): { c: string; t: string } | undefined => {
  const t = [...(m?.name ?? '').trim()][0];
  return m && t ? { c: m.color, t: t.toUpperCase() } : undefined;
};

/** "1 thing", "3 things": a count with its word. */
export const howMany = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "for you" → "For you". */
export const capital = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * What became of the last notification for this device, in a line; null when nothing is known.
 * (The hub's clock and the phone's can differ a little: a minute's grace.)
 */
export function lastPushText(log: PushLog | null, h24: boolean, now = Date.now()): string | null {
  if (!log) return null;
  const at = (ms: number) =>
    new Date(ms).toLocaleString(undefined, { ...(now - ms > 20 * 3600_000 ? { weekday: 'short' as const } : {}), hour: 'numeric', minute: '2-digit', hour12: !h24 });
  const { last, here } = log;
  if (last && (last.status < 200 || last.status > 299)) return `The last one was turned away by the phone’s push service (${[last.status || 'no answer', last.why].filter(Boolean).join(' ')}) · ${at(last.at)}`;
  if (here && (!last || here.at >= last.at - 60_000)) {
    if (!here.shown) return `The last one came ${at(here.at)}, but couldn’t be shown`;
    return here.why === 'unread' ? `The last one came ${at(here.at)}, but couldn’t be read here` : `The last one showed ${at(here.at)}`;
  }
  return last ? `The last one was sent ${at(last.at)}, and hasn’t arrived here` : null;
}
