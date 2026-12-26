/**
 * A message as it's written in a chat ("shopping: milk, eggs", "תור לרופא מחר ב-10"), read as
 * the things in it and the folder it names. Pure, and read twice: by the relay, to say back what
 * it understood (worker/whatsapp.ts), and by the device that adds them (app/mail.ts), so what was
 * said back is what's added.
 */
import { BULLET, fold } from './normalize';
import { parseQuickAdd, type ParseContext, type ParseResult } from './parse';

/** More lines than this in one message is a paste of something else. */
const MAX_THINGS = 60;
/** Commas list things when each is this short ("milk, eggs, brown bread"); else they're a sentence's own. */
const SHORT_WORDS = 3;

/** What a message says to add: each line a thing, and short things between commas each their own. */
export function readMessage(text: string, ctx: ParseContext): ParseResult[] {
  const out: ParseResult[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(BULLET, '').trim();
    if (!line) continue;
    const p = parseQuickAdd(line, ctx);
    // Only a day or a tag in it ("tomorrow"): then the words are the thing.
    if (!p.title) {
      out.push({ title: line, tokens: [] });
      continue;
    }
    // "Pack for Eilat: towels, hats" stays whole (its steps), and so does a link.
    const parts = /:(?!\d)/.test(line)
      ? []
      : p.title
          .split(/\s*(?:,(?!\d)|،|;)\s*/)
          .map((x) => x.trim())
          .filter(Boolean);
    // A day said once is for all of them ("milk, eggs tomorrow").
    if (parts.length > 1 && parts.every((x) => x.split(/\s+/).length <= SHORT_WORDS)) for (const title of parts) out.push({ ...p, title });
    else out.push(p);
  }
  return out.slice(0, MAX_THINGS);
}

/** "Only me", said as a folder would be. */
const ONLY_ME = ['private', 'only me', 'just me', 'me', 'פרטי', 'רק אני', 'רק לי', 'אישי'].map(fold);
export const ME = 'me';

/**
 * The folder a message names, and the message without it: "Shopping: milk", "לקניות: חלב",
 * "add to shopping - milk", the name alone on the first line, or "#shopping" anywhere.
 * "Private: …" / "פרטי: …" is Only me (`ME`). Null when it names none of these.
 */
export function addressOf(text: string, folders: ReadonlyArray<{ id: string; name: string }>): { id: string; rest: string } | null {
  const find = (said: string): string | null => {
    const q = fold(said);
    if (!q) return null;
    const hit = folders.find((f) => fold(f.name) === q);
    return hit ? hit.id : ONLY_ME.includes(q) ? ME : null;
  };
  const m = /^\s*([^\n:]{1,60}?)\s*(?::(?!\d|\/\/)|\n|\s[-–—]\s)\s*([\s\S]+)$/.exec(text);
  if (m) {
    const head = m[1].replace(/^#/, '');
    // As it is; then without "add to", then without the ל or ב in front of it.
    const bare = head.replace(/^(?:add\s+)?(?:to|in)\s+|^(?:(?:ל?הוסיף|תוסיף|תוסיפי)\s+)/i, '');
    const id = find(head) ?? find(bare) ?? (/^[לב]-?\p{L}/u.test(bare) ? find(bare.replace(/^[לב]-?/, '')) : null);
    if (id && m[2].trim()) return { id, rest: m[2].trim() };
  }
  for (const h of text.matchAll(/(?<![\p{L}\p{N}])#([\p{L}\p{N}_-]+)/gu)) {
    const q = fold(h[1]).replace(/\s+/g, '');
    const hit = folders.find((f) => fold(f.name).replace(/\s+/g, '') === q);
    const rest = (text.slice(0, h.index) + text.slice(h.index + h[0].length)).replace(/[ \t]{2,}/g, ' ').trim();
    if (hit && rest) return { id: hit.id, rest };
  }
  return null;
}
