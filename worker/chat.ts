/**
 * What the WhatsApp contact says, and what it understood: the conversation as pure rules
 * (worker/whatsapp.ts does the sending and the keeping). It reads a message with the app's own
 * reader (src/smart/message.ts), so what it says back is what will be added.
 */
import { addDays, fromDateStr, toDateStr } from '../src/core/dates';
import { addressOf, ME, readMessage } from '../src/smart/message';
import { hasHebrew } from '../src/smart/normalize';

export { ME };
/** "Both of us": offered while no folders were picked in Settings. */
export const US = 'us';
const MORE = 'more';

export interface Offered {
  id: string;
  name: string;
  /** Only they see it. */
  private?: boolean;
}

/** How they write days and times (their Settings), and where they are. */
export interface How {
  tz?: string;
  dayFirst?: boolean;
  weekStart?: 0 | 1;
  workdays?: number[];
  h24?: boolean;
}

export type Lang = 'he' | 'en';
export const langOf = (text: string): Lang => (hasHebrew(text) ? 'he' : 'en');

const SAY = {
  en: {
    where: 'Where to?',
    pick: 'Pick a folder',
    folders: 'Folders',
    more: 'More…',
    me: 'Only me',
    us: 'Both of us',
    todo: 'To-Do',
    today: 'today',
    tomorrow: 'tomorrow',
    repeats: 'repeats',
    things: (n: number) => `${n} things`,
    late: 'Already added. You can move it in Gila Hub.',
    gone: 'That folder isn’t offered here any more. Pick another, or send it again.',
    textOnly: 'Only text for now. Write it and I’ll add it.',
    failed: 'That didn’t work. Send it again in a moment.',
  },
  he: {
    where: 'לאן להוסיף?',
    pick: 'בחירת תיקייה',
    folders: 'תיקיות',
    more: 'עוד…',
    me: 'רק אני',
    us: 'שנינו',
    todo: 'To-Do',
    today: 'היום',
    tomorrow: 'מחר',
    repeats: 'חוזר',
    things: (n: number) => `${n} דברים`,
    late: 'כבר נוסף. אפשר להעביר ב-Gila Hub.',
    gone: 'התיקייה הזו כבר לא מוצעת כאן. אפשר לבחור אחרת או לשלוח שוב.',
    textOnly: 'בינתיים רק טקסט. אפשר לכתוב ואוסיף.',
    failed: 'זה לא עבד. כדאי לשלוח שוב עוד רגע.',
  },
} as const;

export const say = (lang: Lang) => SAY[lang];
/** Said once, when a phone is connected (before we know which language they write in). */
export const hello = (name: string) =>
  `✓ Connected${name ? `, ${name}` : ''}. Send me anything and it’s added to Gila Hub.\n✓ מחובר. כל מה שיישלח לכאן יתווסף ל-Gila Hub.`;

/** Their clock, as a local Date here: the relay itself runs on UTC. */
export function theirNow(at: number, tz?: string): Date {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(new Date(at))
        .map((x) => [x.type, Number(x.value)]),
    );
    return new Date(p.year, p.month - 1, p.day, p.hour, p.minute);
  } catch {
    return new Date(at);
  }
}

/** What was understood, in a few words: "tomorrow, 10:00", "3 things". Empty when there's nothing to tell. */
export function understood(text: string, at: number, how: How, lang: Lang): string {
  const s = SAY[lang];
  const now = theirNow(at, how.tz);
  const things = readMessage(text, { now, dayFirst: how.dayFirst, weekStart: how.weekStart, workdays: how.workdays });
  const bits: string[] = [];
  if (things.length > 1) bits.push(s.things(things.length));
  const one = things[0];
  const same = things.every((t) => t.due === one?.due && t.dueTime === one?.dueTime);
  if (one?.due && same) {
    const today = toDateStr(now);
    const day =
      one.due === today
        ? s.today
        : one.due === addDays(today, 1)
          ? s.tomorrow
          : new Intl.DateTimeFormat(lang === 'he' ? 'he' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(fromDateStr(one.due));
    bits.push([day, one.dueTime && clock(one.dueTime, how.h24 !== false)].filter(Boolean).join(', '));
    if (one.repeat) bits.push(s.repeats);
  }
  return bits.join(' · ');
}

function clock(t: string, h24: boolean): string {
  if (h24) return t;
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}

/** Where it goes, once it's known: whose eyes (`private`), and the folder (null: their To-Do, or our shared one). */
export interface Place {
  id: string;
  name: string;
  private: boolean;
  folder: string | null;
}

export function placeOf(id: string, offer: Offered[], lang: Lang): Place | null {
  if (id === ME) return { id, name: SAY[lang].me, private: true, folder: null };
  // Only while there's nothing else to pick: a folder they chose says more than "both of us".
  if (id === US) return { id, name: SAY[lang].us, private: false, folder: null };
  const f = offer.find((o) => o.id === id);
  return f ? { id, name: f.name, private: !!f.private, folder: f.id } : null;
}

/** Does the message say where it goes? Then there's nothing to ask. */
export function named(text: string, offer: Offered[], lang: Lang): { place: Place; rest: string } | null {
  const a = addressOf(text, offer);
  const place = a && placeOf(a.id, offer, lang);
  return place ? { place, rest: a.rest } : null;
}

export const confirmed = (place: Pick<Place, 'name' | 'private'>, what: string) => `✓ ${place.private ? '🔒 ' : ''}${place.name}${what ? ` · ${what}` : ''}`;

// ---------- WhatsApp's own shapes, and their limits ----------

const BUTTON = 20;
const ROW = 24;
const ROWS = 10;
/** As many folders as one list can hold, with "Only me". */
export const MAX_OFFER = ROWS - 1;

/** Cut to fit, and no two alike (WhatsApp turns away two buttons that read the same). */
function titles(names: string[], max: number): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    const cut = (tail = '') => {
      if (name.length + tail.length <= max) return name + tail;
      // Whole characters only: half an emoji is no character at all.
      let kept = '';
      for (const c of name) if (kept.length + c.length <= max - 1 - tail.length) kept += c;
        else break;
      return `${kept.trimEnd()}…${tail}`;
    };
    let t = cut();
    for (let n = 2; seen.has(t); n++) t = cut(` ${n}`);
    seen.add(t);
    return t;
  });
}

/** What a tap sends back: which message, and where to. */
export const tapId = (letter: string, to: string) => `${letter}|${to}`;
export function tapOf(id: unknown): { letter: string; to: string } | null {
  const m = /^([A-Za-z0-9]{16})\|([A-Za-z0-9_-]{1,64})$/.exec(typeof id === 'string' ? id : '');
  return m && { letter: m[1], to: m[2] };
}
export const isMore = (to: string) => to === MORE;

const label = (o: Offered) => (o.private ? `🔒 ${o.name}` : o.name);

/** "Where to?": the folder used last, Only me, and the rest behind More (or all of it, when it's three or fewer). */
export function ask(letter: string, offer: Offered[], last: string | null, lang: Lang): Record<string, unknown> {
  const s = SAY[lang];
  const me = { id: ME, name: `🔒 ${s.me}` };
  const folders = [...offer].sort((a, b) => Number(b.id === last) - Number(a.id === last)).map((o) => ({ id: o.id, name: label(o) }));
  const picks = !folders.length ? [{ id: US, name: s.us }, me] : folders.length <= 2 ? [...folders, me] : [folders[0], me, { id: MORE, name: s.more }];
  const names = titles(picks.map((p) => p.name), BUTTON);
  return {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: s.where },
      action: { buttons: picks.map((p, i) => ({ type: 'reply', reply: { id: tapId(letter, p.id), title: names[i] } })) },
    },
  };
}

/** All of them, as WhatsApp's own list. */
export function askAll(letter: string, offer: Offered[], lang: Lang): Record<string, unknown> {
  const s = SAY[lang];
  const picks = [...offer.slice(0, MAX_OFFER).map((o) => ({ id: o.id, name: label(o) })), { id: ME, name: `🔒 ${s.me}` }];
  const names = titles(picks.map((p) => p.name), ROW);
  return {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: s.where },
      action: { button: s.pick, sections: [{ title: s.folders, rows: picks.map((p, i) => ({ id: tapId(letter, p.id), title: names[i] })) }] },
    },
  };
}

export const words = (body: string): Record<string, unknown> => ({ type: 'text', text: { body, preview_url: false } });
