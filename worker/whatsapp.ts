import { DurableObject } from 'cloudflare:workers';
import { ask, askAll, confirmed, hello, isMore, langOf, MAX_OFFER, named, placeOf, say, tapOf, understood, words, type How, type Lang, type Offered } from './chat';
import type { Env } from './household';
import { markOf } from './mailbox';

/** How long a code from Settings connects a phone. */
const CODE_MS = 30 * 60_000;
/** Not answered in this long: it goes to their own To-Do, only theirs. */
const HOLD_MS = 10 * 60_000;
/** What's kept to know a message again (WhatsApp may send one twice, for a week), and a question asked. */
const KEEP_MS = 8 * 86_400_000;
const API = 'https://graph.facebook.com/v27.0';
/** No 0/O, 1/I/L (the app's own code alphabet). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const SPOKEN = /([2-9A-HJKMNP-Z]{4})-([2-9A-HJKMNP-Z]{4})(?![0-9A-Z])/;
/** Things sent that aren't words: answered, so nobody waits for them. (A reaction isn't.) */
const NOT_WORDS = new Set(['image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts']);

type Person = { hh: string; member: string };
type Row = { offer: string; how: string; last: string | null; name: string };

interface Incoming {
  id: string;
  from?: string;
  from_user_id?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  interactive?: { button_reply?: { id?: string }; list_reply?: { id?: string } };
}

/** What became of an answer: Meta takes one first, and says only later that it couldn't be delivered. */
interface Status {
  status?: string;
  errors?: Array<{ code?: number }>;
}

export interface Contact {
  /** The hub has a WhatsApp number to use at all. */
  on: boolean;
  number: string | null;
  /** My phones that are connected, by the end of their number. */
  phones: string[];
  /** WhatsApp turned the last reply away, and with what (an expired token is 190). */
  trouble: { at: number; code: number } | null;
}

export const configured = (env: Env) => !!(env.WA_TOKEN && env.WA_PHONE_ID && env.WA_SECRET);

/**
 * The hub's WhatsApp contact (docs/10-WHATSAPP.md): one for the whole relay. It knows which phone
 * is whose (as a mark, never the number), the names of the folders each of us chose to offer
 * there, and nothing else of ours. What we send it goes straight to our household's box, sealed
 * (Household.mailIn); the words are never written down here.
 */
export class WhatsApp extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS phones (who TEXT PRIMARY KEY, hh TEXT NOT NULL, member TEXT NOT NULL, tail TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS people (hh TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', offer TEXT NOT NULL DEFAULT '[]', how TEXT NOT NULL DEFAULT '{}', last TEXT, PRIMARY KEY (hh, member));
      CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, hh TEXT NOT NULL, member TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS asked (letter TEXT PRIMARY KEY, hh TEXT NOT NULL, member TEXT NOT NULL, lang TEXT NOT NULL, what TEXT NOT NULL, at INTEGER NOT NULL);
    `);
  }

  // ---------- from the app (through its own household, which has checked it's let in) ----------

  async contact(hh: string, member: string): Promise<Contact> {
    if (!configured(this.env)) return { on: false, number: null, phones: [], trouble: null };
    const phones = this.sql.exec<{ tail: string }>('SELECT DISTINCT tail FROM phones WHERE hh = ? AND member = ?', hh, member).toArray();
    return { on: true, number: await this.number(), phones: phones.map((p) => p.tail), trouble: JSON.parse(this.kv('trouble') ?? 'null') };
  }

  /** A code to send the contact from the phone to connect. One at a time for each of us. */
  code(hh: string, member: string): string {
    const now = Date.now();
    this.sql.exec('DELETE FROM codes WHERE at < ? OR (hh = ? AND member = ?)', now - CODE_MS, hh, member);
    let code = '';
    while (code.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && code.length < 8) code += ALPHABET[b % 31];
    this.sql.exec('INSERT INTO codes (code, hh, member, at) VALUES (?, ?, ?, ?)', code, hh, member, now);
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }

  /** The folders I offer there (their names: what this contact knows of ours), and how I write days. */
  offer(hh: string, member: string, name: string, folders: Offered[], how: How): void {
    const clean = folders.slice(0, MAX_OFFER).map((f) => ({ id: String(f.id).slice(0, 64), name: String(f.name).slice(0, 80), ...(f.private ? { private: true } : {}) }));
    this.sql.exec(
      'INSERT INTO people (hh, member, name, offer, how) VALUES (?, ?, ?, ?, ?) ON CONFLICT(hh, member) DO UPDATE SET name = excluded.name, offer = excluded.offer, how = excluded.how',
      hh,
      member,
      name.slice(0, 40),
      JSON.stringify(clean),
      JSON.stringify(how).slice(0, 500),
    );
  }

  /** Disconnect my phones: what this contact knew of me goes with them. */
  forget(hh: string, member: string): void {
    for (const t of ['phones', 'people', 'codes', 'asked']) this.sql.exec(`DELETE FROM ${t} WHERE hh = ? AND member = ?`, hh, member);
  }

  // ---------- from WhatsApp ----------

  /** A webhook call, already known to be Meta's. Throws when something should be sent again. */
  async receive(body: unknown): Promise<void> {
    const entries = (body as { entry?: Array<{ changes?: Array<{ field?: string; value?: { metadata?: { phone_number_id?: string }; messages?: Incoming[]; statuses?: Status[] } }> }> })?.entry ?? [];
    for (const change of entries.flatMap((e) => e.changes ?? [])) {
      const v = change.value;
      if (change.field !== 'messages' || !v || (v.metadata?.phone_number_id && v.metadata.phone_number_id !== this.env.WA_PHONE_ID)) continue;
      for (const s of v.statuses ?? []) this.became(s);
      for (const m of v.messages ?? []) {
        if (typeof m.id !== 'string') continue;
        const now = Date.now();
        this.sql.exec('DELETE FROM seen WHERE at < ?', now - KEEP_MS);
        this.sql.exec('DELETE FROM asked WHERE at < ?', now - KEEP_MS);
        if (this.sql.exec('INSERT OR IGNORE INTO seen (id, at) VALUES (?, ?)', m.id, now).rowsWritten === 0) continue;
        try {
          await this.hear(m);
        } catch (e) {
          // Not taken in: WhatsApp sends it again, and then it isn't one we've seen.
          this.sql.exec('DELETE FROM seen WHERE id = ?', m.id);
          throw e;
        }
      }
    }
  }

  /** One that Meta took and then couldn't deliver is trouble until another gets through. */
  private became(s: Status): void {
    if (s.status === 'failed') {
      const code = Number(s.errors?.[0]?.code) || 0;
      console.warn(`whatsapp not delivered: code ${code}`);
      this.setKv('trouble', JSON.stringify({ at: Date.now(), code, late: true }));
    } else if (s.status === 'delivered' || s.status === 'read') this.sql.exec("DELETE FROM kv WHERE k = 'trouble'");
  }

  private async hear(m: Incoming): Promise<void> {
    // Someone with a username may come without a number: their WhatsApp id is always there.
    const ids = [m.from_user_id, m.from].filter((x): x is string => typeof x === 'string' && !!x);
    if (!ids.length) return;
    const marks = await Promise.all(ids.map((id) => markOf(this.env.WA_SECRET!, id)));
    const text = m.type === 'text' ? (m.text?.body ?? '').trim() : '';

    const code = text.length < 200 ? SPOKEN.exec(text.toUpperCase()) : null;
    if (code && (await this.link(code[1] + code[2], marks, m))) return;

    const who = this.whose(marks);
    // Anyone else is not answered at all.
    if (!who) return;
    const me = this.sql.exec<Row>('SELECT name, offer, how, last FROM people WHERE hh = ? AND member = ?', who.hh, who.member).toArray()[0];
    const offer = JSON.parse(me?.offer ?? '[]') as Offered[];
    const how = JSON.parse(me?.how ?? '{}') as How;

    const tap = tapOf(m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id);
    if (tap) return this.tapped(m, who, offer, tap);
    if (!text) {
      if (NOT_WORDS.has(m.type ?? '')) await this.reply(m, words(say('en').textOnly + '\n' + say('he').textOnly));
      return;
    }

    const lang = langOf(text);
    const at = Number(m.timestamp) * 1000 || Date.now();
    const letter = newId();
    const house = this.env.HOUSEHOLD.get(this.env.HOUSEHOLD.idFromName(who.hh));
    const to = named(text, offer, lang);
    const said = to?.rest ?? text;
    const what = understood(said, at, how, lang);
    const kept = await house.mailIn(who.hh, { id: letter, member: who.member, text: said, at, to: to ? { private: to.place.private, folder: to.place.folder } : null, hold: Number(this.env.WA_HOLD_MS) || HOLD_MS });
    if (!kept) {
      await this.reply(m, words(say(lang).failed));
      return;
    }
    if (to) {
      this.used(who, to.place.folder);
      await this.reply(m, words(confirmed(to.place, what)));
      return;
    }
    this.sql.exec('INSERT INTO asked (letter, hh, member, lang, what, at) VALUES (?, ?, ?, ?, ?, ?)', letter, who.hh, who.member, lang, what, Date.now());
    await this.reply(m, ask(letter, offer, me?.last ?? null, lang));
  }

  /** They picked where it goes (or asked to see the rest). */
  private async tapped(m: Incoming, who: Person, offer: Offered[], tap: { letter: string; to: string }): Promise<void> {
    const q = this.sql.exec<{ lang: Lang; what: string }>('SELECT lang, what FROM asked WHERE letter = ? AND hh = ? AND member = ?', tap.letter, who.hh, who.member).toArray()[0];
    if (!q) return;
    if (isMore(tap.to)) return this.reply(m, askAll(tap.letter, offer, q.lang));
    const place = placeOf(tap.to, offer, q.lang);
    if (!place) return this.reply(m, words(say(q.lang).gone));
    const house = this.env.HOUSEHOLD.get(this.env.HOUSEHOLD.idFromName(who.hh));
    const moved = await house.mailTo(tap.letter, { private: place.private, folder: place.folder });
    if (moved) this.used(who, place.folder);
    await this.reply(m, words(moved ? confirmed(place, q.what) : say(q.lang).late));
  }

  /** A code from Settings: this phone is theirs from now on. */
  private async link(code: string, marks: string[], m: Incoming): Promise<boolean> {
    const hit = this.sql.exec<Person>('SELECT hh, member FROM codes WHERE code = ? AND at > ?', code, Date.now() - CODE_MS).toArray()[0];
    if (!hit) return false;
    this.sql.exec('DELETE FROM codes WHERE code = ?', code);
    const tail = (m.from ?? '').slice(-4);
    for (const who of marks)
      this.sql.exec('INSERT INTO phones (who, hh, member, tail, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(who) DO UPDATE SET hh = excluded.hh, member = excluded.member, tail = excluded.tail, at = excluded.at', who, hit.hh, hit.member, tail, Date.now());
    const name = this.sql.exec<{ name: string }>('SELECT name FROM people WHERE hh = ? AND member = ?', hit.hh, hit.member).toArray()[0]?.name ?? '';
    await this.reply(m, words(hello(name)));
    return true;
  }

  private whose(marks: string[]): Person | null {
    for (const who of marks) {
      const hit = this.sql.exec<Person>('SELECT hh, member FROM phones WHERE who = ?', who).toArray()[0];
      if (hit) return hit;
    }
    return null;
  }

  private used(who: Person, folder: string | null): void {
    if (folder) this.sql.exec('UPDATE people SET last = ? WHERE hh = ? AND member = ?', folder, who.hh, who.member);
  }

  // ---------- to WhatsApp ----------

  private kv(k: string): string | null {
    return this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0]?.v ?? null;
  }

  private setKv(k: string, v: string): void {
    this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
  }

  private async graph(path: string, body?: unknown): Promise<Record<string, unknown> | null> {
    try {
      const res = await fetch(`${this.env.WA_API || API}/${this.env.WA_PHONE_ID}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${this.env.WA_TOKEN}`, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10_000),
      });
      const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok) {
        // Taken isn't delivered: trouble that came later stays until one gets through (`became`).
        if (!(JSON.parse(this.kv('trouble') ?? '{}') as { late?: boolean }).late) this.sql.exec("DELETE FROM kv WHERE k = 'trouble'");
        return out;
      }
      const code = Number((out.error as { code?: number } | undefined)?.code) || res.status;
      console.warn(`whatsapp refused: status ${res.status} code ${code}`);
      this.setKv('trouble', JSON.stringify({ at: Date.now(), code }));
    } catch {
      this.setKv('trouble', JSON.stringify({ at: Date.now(), code: 0 }));
    }
    return null;
  }

  /** Answer that very message. One that can't be sent is let go: what they wrote is already kept. */
  private async reply(m: Incoming, message: Record<string, unknown>): Promise<void> {
    await this.graph('/messages', {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...(m.from ? { to: m.from } : { recipient: m.from_user_id }),
      context: { message_id: m.id },
      ...message,
    });
  }

  /** The contact's own number, digits only (for a wa.me link). Kept by the number's id: it's changed with it. */
  private async number(): Promise<string | null> {
    const k = `number:${this.env.WA_PHONE_ID}`;
    const have = this.kv(k);
    if (have) return have;
    const said = (await this.graph('?fields=display_phone_number'))?.display_phone_number;
    const digits = typeof said === 'string' ? said.replace(/\D/g, '') : '';
    if (digits) this.setKv(k, digits);
    return digits || null;
  }
}

function newId(): string {
  const abc = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => abc[b % 62]).join('');
}
