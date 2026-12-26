import { DurableObject } from 'cloudflare:workers';
import { generateVapidKeys, sendPush, type PushSub, type SendResult, type VapidKeys } from './webpush';
import { bundles } from './bundle';
import type { How, Offered } from './chat';
import { sealLetter } from './mailbox';
import type { WhatsApp } from './whatsapp';

export interface Env {
  HOUSEHOLD: DurableObjectNamespace<Household>;
  INVITES: DurableObjectNamespace;
  ASSETS: Fetcher;
  WHATSAPP: DurableObjectNamespace<WhatsApp>;
  /** The WhatsApp contact (docs/10-WHATSAPP.md): all three, or there is none. Secrets, set on Cloudflare. */
  WA_TOKEN?: string;
  WA_PHONE_ID?: string;
  WA_SECRET?: string;
  /** For tests: another address than Meta's, and a shorter wait for an answer. */
  WA_API?: string;
  WA_HOLD_MS?: string;
}

/** A letter lent to a device is its own for this long; then, if it never said it was added, another may have it. */
const LEND_MS = 30_000;
/** No open app took it in this long: a phone is woken. */
const WAKE_MS = 6_000;
/** Lent this often and never added: it waits for an app to open, and nobody is woken again. */
const MAX_LENT = 5;
const SCOPE = /^(?:h|p:[A-Za-z0-9]{1,64})$/;

interface Attachment {
  dev: string;
  member: string;
  ready: boolean;
  presence: string | null;
  presenceAt: number;
}

const PAGE = 250;
const MAX_OP_BYTES = 64 * 1024;
/** A page of the whole log (export): as many rows as fit in about this much. */
const EXPORT_BYTES = 1_500_000;
const EXPORT_ROWS = 1000;
/** Recovery copies one household may have kept track of (two people, a few codes each over time). */
const MAX_RECS = 32;
const RID = /^[A-Za-z0-9_-]{16,64}$/;
const enc = new TextEncoder();

async function sha256(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

/** Reads `Sec-WebSocket-Protocol: gila, <token>` or `Authorization: Bearer <token>`. */
function tokenOf(req: Request): string | null {
  const proto = req.headers.get('sec-websocket-protocol');
  if (proto) {
    const parts = proto.split(',').map((p) => p.trim());
    if (parts[0] === 'gila' && parts[1]) return parts[1];
  }
  const auth = req.headers.get('authorization');
  return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}

/**
 * One Durable Object per household. It stores only ciphertext: an append-only
 * op log, push subscriptions, and sealed reminders. It relays live changes over
 * hibernatable WebSockets and fires reminders with alarms.
 */
export class Household extends DurableObject<Env> {
  private sql: SqlStorage;
  private vapid: VapidKeys | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ops (seq INTEGER PRIMARY KEY AUTOINCREMENT, cid TEXT NOT NULL, dev TEXT NOT NULL, k TEXT NOT NULL, c TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS ops_cid ON ops(dev, cid);
      CREATE TABLE IF NOT EXISTS subs (dev TEXT PRIMARY KEY, member TEXT NOT NULL, sub TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, at INTEGER NOT NULL, members TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS reminders_at ON reminders(at);
      CREATE TABLE IF NOT EXISTS recs (rid TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (dev TEXT PRIMARY KEY, member TEXT NOT NULL, label TEXT, first INTEGER NOT NULL, last INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS boxes (k TEXT PRIMARY KEY, pub TEXT NOT NULL, priv TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mail (id TEXT PRIMARY KEY, sender TEXT NOT NULL, folder TEXT, k TEXT NOT NULL, h TEXT, p TEXT, at INTEGER NOT NULL, ready INTEGER NOT NULL, lent INTEGER NOT NULL DEFAULT 0, times INTEGER NOT NULL DEFAULT 0, ring INTEGER, rung INTEGER NOT NULL DEFAULT 0);
    `);
    // What a phone's app understands (2: several notes in one push, bundle.ts). Added later:
    // phones from before it are 1 until their app says otherwise.
    try {
      this.sql.exec('ALTER TABLE subs ADD COLUMN v INTEGER NOT NULL DEFAULT 1');
    } catch {
      /* already there */
    }
  }

  private kv(k: string): string | null {
    const row = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return row?.v ?? null;
  }

  private setKv(k: string, v: string): void {
    this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v);
  }

  /** Trust on first use: the first device to connect sets the household's auth hash. */
  private async authorize(req: Request): Promise<boolean> {
    const token = tokenOf(req);
    if (!token || token.length < 20 || token.length > 200) return false;
    const hash = await sha256(token);
    const stored = this.kv('auth');
    // A copy is being put back (`restore`): nobody is let in, and nobody claims it, until it's whole.
    if (!stored && this.kv('importing')) return false;
    if (!stored) {
      this.setKv('auth', hash);
      this.setKv('created', String(Date.now()));
      return true;
    }
    return stored === hash;
  }

  private async vapidKeys(): Promise<VapidKeys> {
    if (this.vapid) return this.vapid;
    const raw = this.kv('vapid');
    if (raw) return (this.vapid = JSON.parse(raw) as VapidKeys);
    const keys = await generateVapidKeys();
    this.setKv('vapid', JSON.stringify(keys));
    return (this.vapid = keys);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const action = url.pathname.split('/').slice(4).join('/'); // /api/h/:id/<action>
    if (action === 'import') return this.restore(req);
    // The off-site copy reads with a key of its own, which can do nothing else.
    if (action === 'export' && req.method === 'GET' && (await this.copier(req))) return this.export(url, true);
    if (!(await this.authorize(req))) return json({ error: 'unauthorized' }, 401);
    if (!this.kv('origin')) this.setKv('origin', url.origin);

    if (action === 'ws') {
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected websocket' }, 426);
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ dev: '', member: '', ready: false, presence: null, presenceAt: 0 } satisfies Attachment);
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'gila' } });
    }

    if (action === 'vapid' && req.method === 'GET') return json({ publicKey: (await this.vapidKeys()).publicKey });

    if (action === 'subscribe' && req.method === 'POST') {
      const body = (await req.json()) as { dev: string; member: string; sub: PushSub; v?: number };
      if (!body?.dev || !body.sub?.endpoint?.startsWith('https://')) return json({ error: 'bad subscription' }, 400);
      this.sql.exec(
        'INSERT INTO subs (dev, member, sub, at, v) VALUES (?, ?, ?, ?, ?) ON CONFLICT(dev) DO UPDATE SET member = excluded.member, sub = excluded.sub, at = excluded.at, v = excluded.v',
        body.dev,
        body.member,
        JSON.stringify(body.sub),
        Date.now(),
        Math.min(3, Math.max(1, Math.floor(Number(body.v)) || 1)),
      );
      return json({ ok: true });
    }

    // What became of the last push to a device, and whether it is signed up at all.
    if (action === 'pushlog' && req.method === 'GET') {
      const dev = url.searchParams.get('dev') ?? '';
      const on = this.sql.exec('SELECT 1 FROM subs WHERE dev = ?', dev).toArray().length > 0;
      return json({ on, last: JSON.parse(this.kv(`push:${dev}`) ?? 'null') });
    }

    // Our devices: each says who it is when it connects (its name sealed: the relay can't read
    // it). A removed one is turned away from then on, and told so, and its pushes stop.
    if (action === 'devices' && req.method === 'GET') {
      const rows = this.sql.exec<{ dev: string; member: string; label: string | null; first: number; last: number }>('SELECT dev, member, label, first, last FROM devices WHERE gone = 0 ORDER BY first').toArray();
      return json({ devices: rows });
    }

    if (action === 'unpair' && req.method === 'POST') {
      const body = (await req.json()) as { dev?: string };
      const dev = String(body?.dev ?? '').slice(0, 64);
      if (!dev) return json({ error: 'no device' }, 400);
      this.sql.exec("INSERT INTO devices (dev, member, first, last, gone) VALUES (?, '', ?, ?, 1) ON CONFLICT(dev) DO UPDATE SET gone = 1", dev, Date.now(), Date.now());
      this.sql.exec('DELETE FROM subs WHERE dev = ?', dev);
      for (const ws of this.ctx.getWebSockets()) if (this.att(ws).dev === dev) this.turnAway(ws);
      this.broadcastPresence();
      return json({ ok: true });
    }

    if (action === 'unsubscribe' && req.method === 'POST') {
      const body = (await req.json()) as { dev: string };
      this.sql.exec('DELETE FROM subs WHERE dev = ?', body.dev);
      return json({ ok: true });
    }

    if (action === 'reminders' && req.method === 'POST') {
      const body = (await req.json()) as {
        upsert?: Array<{ id: string; at: number; members: string[]; payload: string }>;
        remove?: string[];
        removePrefix?: string[];
      };
      for (const id of body.remove ?? []) this.sql.exec('DELETE FROM reminders WHERE id = ?', id);
      for (const p of body.removePrefix ?? []) this.sql.exec("DELETE FROM reminders WHERE id LIKE ? || '%'", p);
      for (const r of body.upsert ?? []) {
        if (!r.id || !Number.isFinite(r.at) || r.payload.length > 3000) continue;
        this.sql.exec(
          'INSERT INTO reminders (id, at, members, payload) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, members = excluded.members, payload = excluded.payload',
          r.id,
          r.at,
          JSON.stringify(r.members),
          r.payload,
        );
      }
      await this.scheduleAlarm();
      return json({ ok: true });
    }

    if (action === 'notify' && req.method === 'POST') {
      const body = (await req.json()) as { members: string[]; payload: string; topic?: string; dev?: string };
      if (!body.payload || body.payload.length > 3000) return json({ error: 'bad payload' }, 400);
      const r = await this.pushTo(body.members, body.payload, { urgency: 'high', ttl: 3600, topic: body.topic, dev: body.dev });
      return json({ ok: true, ...r });
    }

    if (action === 'invite' && req.method === 'POST') {
      const body = (await req.json()) as { iid: string; blob: string };
      if (!body.iid || !body.blob || body.blob.length > 8000) return json({ error: 'bad invite' }, 400);
      const stub = this.env.INVITES.get(this.env.INVITES.idFromName('invites'));
      return stub.fetch(new Request(`https://invites/put/${body.iid}`, { method: 'PUT', body: body.blob }));
    }

    // Keep (or replace) a member's recovery copy. Only a device of this household can.
    if (action === 'recovery' && req.method === 'POST') {
      const body = (await req.json()) as { rid: string; blob: string; old?: string | null };
      if (!RID.test(body.rid ?? '') || !body.blob || body.blob.length > 8000) return json({ error: 'bad recovery' }, 400);
      const old = body.old && RID.test(body.old) ? `?old=${body.old}` : '';
      const stub = this.env.INVITES.get(this.env.INVITES.idFromName('invites'));
      const res = await stub.fetch(new Request(`https://invites/recovery/put/${body.rid}${old}`, { method: 'PUT', body: body.blob }));
      if (res.ok) {
        this.noteRecovery(body.rid);
        if (old) this.sql.exec('DELETE FROM recs WHERE rid = ?', body.old);
      }
      return res;
    }

    // A recovery copy made before the hub kept track of whose is whose: the app says so once.
    if (action === 'recnote' && req.method === 'POST') {
      const body = (await req.json()) as { rid: string };
      if (!RID.test(body.rid ?? '')) return json({ error: 'bad recovery' }, 400);
      this.noteRecovery(body.rid);
      return json({ ok: true });
    }

    // The off-site copy: its key (set, replaced or taken away), and when it last read everything.
    if (action === 'backup' && req.method === 'POST') {
      const body = (await req.json()) as { token: string | null };
      if (body.token === null) {
        this.sql.exec("DELETE FROM kv WHERE k = 'backup' OR k = 'backup:last'");
        return json({ ok: true, on: false });
      }
      if (typeof body.token !== 'string' || body.token.length < 20 || body.token.length > 200) return json({ error: 'bad token' }, 400);
      this.setKv('backup', await sha256(body.token));
      return json({ ok: true, on: true });
    }
    if (action === 'backup' && req.method === 'GET') {
      return json({ on: !!this.kv('backup'), last: JSON.parse(this.kv('backup:last') ?? 'null'), seq: this.maxSeq() });
    }

    // The sealed log, a page at a time: for looking back in time (the app, its own scopes).
    if (action === 'export' && req.method === 'GET') return this.export(url, false);

    if (action === 'mail' && req.method === 'POST') return this.mail(await req.json());
    if (action === 'whatsapp' && req.method === 'POST') return this.whatsapp(url.pathname.split('/')[3], await req.json());

    if (action === 'stats' && req.method === 'GET') {
      const ops = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM ops').toArray()[0]?.n ?? 0;
      const subs = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM subs').toArray()[0]?.n ?? 0;
      return json({ ops, subs, devices: this.ctx.getWebSockets().length });
    }

    return json({ error: 'not found' }, 404);
  }

  // ---------- mail: what we send the WhatsApp contact, until a device of ours adds it ----------

  /**
   * A message comes in. It's sealed here and now, and only that is kept. With nowhere picked yet
   * (`to` null) it's sealed both ways, for us and for its sender alone, and held for their answer:
   * the one they pick is delivered and the other is never handed out. No answer in `hold`: theirs
   * alone. False when their boxes aren't there (their app makes them when the phone is connected).
   */
  async mailIn(hh: string, m: { id: string; member: string; text: string; at: number; to: { private: boolean; folder: string | null } | null; hold: number }): Promise<boolean> {
    const mine = `p:${m.member}`;
    const pub = (k: string) => this.sql.exec<{ pub: string }>('SELECT pub FROM boxes WHERE k = ?', k).toArray()[0]?.pub;
    const [ours, own] = [pub('h'), pub(mine)];
    if (!ours || !own) return false;
    const seal = (key: string, k: string) => sealLetter(key, { text: m.text, at: m.at }, `${hh}|${k}|mail`);
    const h = !m.to || !m.to.private ? await seal(ours, 'h') : null;
    const p = !m.to || m.to.private ? await seal(own, mine) : null;
    const ready = Date.now() + (m.to ? 0 : m.hold);
    this.sql.exec('INSERT INTO mail (id, sender, folder, k, h, p, at, ready, ring) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', m.id, m.member, m.to?.folder ?? null, m.to && !m.to.private ? 'h' : mine, h, p, m.at, ready, ready);
    await this.ring();
    return true;
  }

  /** They picked where it goes. False when it has gone out already (or never needed asking). */
  async mailTo(id: string, to: { private: boolean; folder: string | null }): Promise<boolean> {
    const now = Date.now();
    const moved = this.sql.exec(
      "UPDATE mail SET k = CASE WHEN ? THEN 'p:' || sender ELSE 'h' END, folder = ?, ready = ?, ring = ?, rung = 0 WHERE id = ? AND times = 0 AND h IS NOT NULL AND p IS NOT NULL",
      to.private ? 1 : 0,
      to.folder,
      now,
      now,
      id,
    ).rowsWritten;
    if (moved) await this.ring();
    return moved > 0;
  }

  /** The app's side of the box: what it has to open them with, taking what waits, and saying it's added. */
  private async mail(body: { step?: string; member?: string; boxes?: Array<{ k: string; pub: string; priv: string }>; ids?: string[] }): Promise<Response> {
    const mine = `p:${String(body.member ?? '').slice(0, 64)}`;
    const boxes = () => this.sql.exec<{ k: string; pub: string; priv: string }>("SELECT k, pub, priv FROM boxes WHERE k = 'h' OR k = ?", mine).toArray();
    if (body.step === 'boxes') {
      // The first one made stays: another device may have made its own at the same moment.
      for (const b of body.boxes ?? []) {
        if (!SCOPE.test(b.k ?? '') || typeof b.pub !== 'string' || b.pub.length > 120 || typeof b.priv !== 'string' || b.priv.length > 2000) continue;
        this.sql.exec('INSERT OR IGNORE INTO boxes (k, pub, priv) VALUES (?, ?, ?)', b.k, b.pub, b.priv);
      }
      return json({ boxes: boxes() });
    }
    if (body.step === 'take') {
      const now = Date.now();
      const rows = this.sql
        .exec<{ id: string; k: string; c: string; from: string; folder: string | null; times: number }>(
          "SELECT id, k, CASE WHEN k = 'h' THEN h ELSE p END AS c, sender AS \"from\", folder, times FROM mail WHERE ready <= ? AND lent < ? AND (k = 'h' OR k = ?) ORDER BY at, rowid LIMIT 50",
          now,
          now,
          mine,
        )
        .toArray();
      for (const r of rows) {
        const back = now + LEND_MS;
        this.sql.exec("UPDATE mail SET lent = ?, times = times + 1, ring = ?, rung = 0, h = CASE WHEN k = 'h' THEN h END, p = CASE WHEN k = 'h' THEN NULL ELSE p END WHERE id = ?", back, r.times + 1 < MAX_LENT ? back + 1000 : null, r.id);
      }
      if (rows.length) await this.scheduleAlarm();
      return json({ letters: rows.map(({ times: _, ...r }) => r), boxes: rows.length ? boxes() : [] });
    }
    if (body.step === 'got') {
      for (const id of (body.ids ?? []).slice(0, 100)) this.sql.exec('DELETE FROM mail WHERE id = ?', String(id));
      return json({ ok: true });
    }
    return json({ error: 'bad step' }, 400);
  }

  /**
   * Say there's mail: to the open apps first; if none has taken it a moment later, wake a phone.
   * Never one of Apple's: a push there must show a notification every time, and this one says
   * nothing yet. (Those add it when the app opens.)
   */
  private async ring(): Promise<void> {
    const now = Date.now();
    const due = this.sql.exec<{ id: string; k: string; sender: string; rung: number }>('SELECT id, k, sender, rung FROM mail WHERE ring <= ? AND ready <= ?', now, now).toArray();
    const wake = new Set<string>();
    for (const m of due) {
      if (m.rung) wake.add(this.wakes(m.sender).length || m.k !== 'h' ? m.sender : '*');
      this.sql.exec('UPDATE mail SET rung = 1, ring = ? WHERE id = ?', m.rung ? null : now + WAKE_MS, m.id);
    }
    const fresh = due.filter((m) => !m.rung);
    for (const ws of fresh.length ? this.ctx.getWebSockets() : []) {
      const a = this.att(ws);
      if (a.ready && fresh.some((m) => m.k === 'h' || m.k === `p:${a.member}`)) this.send(ws, { type: 'mail' });
    }
    await this.scheduleAlarm();
    for (const who of wake) for (const dev of this.wakes(who === '*' ? null : who)) await this.pushTo([dev.member], '{"mail":1}', { urgency: 'high', ttl: 86_400, topic: 'mail', dev: dev.dev });
  }

  /** The phones and computers that can be woken to add things by themselves (one person's, or anyone's). */
  private wakes(member: string | null): Array<{ dev: string; member: string }> {
    return this.sql
      .exec<{ dev: string; member: string; sub: string }>('SELECT dev, member, sub FROM subs WHERE v >= 3')
      .toArray()
      .filter((s) => (!member || s.member === member) && !new URL((JSON.parse(s.sub) as PushSub).endpoint).host.endsWith('.apple.com'));
  }

  private waiting(member: string): boolean {
    const now = Date.now();
    return this.sql.exec("SELECT 1 FROM mail WHERE ready <= ? AND lent < ? AND (k = 'h' OR k = ?) LIMIT 1", now, now, `p:${member}`).toArray().length > 0;
  }

  /** The app's settings for the contact, passed on: only a device of this household gets this far. */
  private async whatsapp(hh: string, body: { step?: string; member?: string; name?: string; folders?: Offered[]; how?: How }): Promise<Response> {
    const member = String(body.member ?? '');
    if (!/^[A-Za-z0-9]{1,64}$/.test(member)) return json({ error: 'no member' }, 400);
    const wa = this.env.WHATSAPP.get(this.env.WHATSAPP.idFromName('whatsapp'));
    if (body.step === 'code') return json({ code: await wa.code(hh, member) });
    if (body.step === 'offer') await wa.offer(hh, member, String(body.name ?? ''), Array.isArray(body.folders) ? body.folders : [], body.how ?? {});
    else if (body.step === 'forget') await wa.forget(hh, member);
    else if (body.step !== 'state') return json({ error: 'bad step' }, 400);
    return json(await wa.contact(hh, member));
  }

  // ---------- the off-site copy ----------

  /** Is this the off-site copy's own key? */
  private async copier(req: Request): Promise<boolean> {
    const token = tokenOf(req);
    const stored = this.kv('backup');
    return !!token && !!stored && token.length >= 20 && token.length <= 200 && (await sha256(token)) === stored;
  }

  private noteRecovery(rid: string): void {
    const n = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM recs').toArray()[0]?.n ?? 0;
    if (n >= MAX_RECS) this.sql.exec('DELETE FROM recs WHERE rid = (SELECT rid FROM recs ORDER BY at LIMIT 1)');
    this.sql.exec('INSERT INTO recs (rid, at) VALUES (?, ?) ON CONFLICT(rid) DO NOTHING', rid, Date.now());
  }

  /**
   * A page of the log after `after`, still sealed. For the app (`member`: the scopes that device
   * reads), and for the off-site copy (`whole`): every scope, with what a new hub needs to stand
   * in for this one (the hash that lets our devices in, our recovery copies). None of it can be
   * read without our keys, which never come here.
   */
  private async export(url: URL, whole: boolean): Promise<Response> {
    const after = Number(url.searchParams.get('after')) || 0;
    const member = whole ? null : (url.searchParams.get('member') ?? '').slice(0, 64);
    const rows: Array<{ seq: number; cid: string; dev: string; k: string; c: string; at: number }> = [];
    let bytes = 0;
    let more = false;
    const cursor = whole
      ? this.sql.exec<(typeof rows)[number]>('SELECT seq, cid, dev, k, c, at FROM ops WHERE seq > ? ORDER BY seq', after)
      : this.sql.exec<(typeof rows)[number]>("SELECT seq, cid, dev, k, c, at FROM ops WHERE seq > ? AND (k = 'h' OR k = ?) ORDER BY seq", after, `p:${member}`);
    for (const row of cursor) {
      if (rows.length >= EXPORT_ROWS || (rows.length && bytes + row.c.length > EXPORT_BYTES)) {
        more = true;
        break;
      }
      rows.push(row);
      bytes += row.c.length;
    }
    const next = rows.length ? rows[rows.length - 1].seq : after;
    // `seq`: how far the log goes in all (a copy that is further along than that is of another log).
    const out: Record<string, unknown> = { ops: rows, cursor: next, more, epoch: this.kv('created'), seq: this.maxSeq() };
    if (whole && !more) {
      out.auth = this.kv('auth');
      out.recovery = await this.recoveries();
      this.setKv('backup:last', JSON.stringify({ at: Date.now(), seq: this.maxSeq() }));
    }
    return json(out);
  }

  /** Our recovery copies (each sealed with its person's code), from where they're kept. */
  private async recoveries(): Promise<Array<{ rid: string; blob: string; at: number }>> {
    const rids = this.sql
      .exec<{ rid: string }>('SELECT rid FROM recs')
      .toArray()
      .map((r) => r.rid);
    if (!rids.length) return [];
    const stub = this.env.INVITES.get(this.env.INVITES.idFromName('invites'));
    const res = await stub.fetch(new Request('https://invites/recovery/list', { method: 'POST', body: JSON.stringify({ rids }) }));
    return res.ok ? ((await res.json()) as { rows: Array<{ rid: string; blob: string; at: number }> }).rows : [];
  }

  /**
   * Put a copy back into a hub that holds nothing yet (`npm run backup:restore`): begin, the log
   * in pieces, end. Until `end` nobody is let in; after it, the household's own devices are, by
   * the same hash as before. A hub somebody already uses is never written this way.
   */
  private async restore(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ error: 'not found' }, 404);
    if (this.kv('auth')) return json({ error: 'in use' }, 409);
    const token = tokenOf(req);
    if (!token || token.length < 20 || token.length > 200) return json({ error: 'unauthorized' }, 401);
    const hash = await sha256(token);
    const body = (await req.json()) as {
      step: 'begin' | 'ops' | 'end';
      ops?: Array<{ seq: number; cid: string; dev: string; k: string; c: string; at: number }>;
      auth?: string;
      count?: number;
      recovery?: Array<{ rid: string; blob: string }>;
    };
    if (body.step === 'begin') {
      this.sql.exec('DELETE FROM ops');
      this.setKv('importing', hash);
      return json({ ok: true });
    }
    if (this.kv('importing') !== hash) return json({ error: 'unauthorized' }, 401);
    if (body.step === 'ops') {
      for (const o of body.ops ?? []) {
        if (!Number.isInteger(o.seq) || o.seq < 1 || typeof o.cid !== 'string' || typeof o.dev !== 'string' || typeof o.c !== 'string' || o.c.length > MAX_OP_BYTES) continue;
        if (o.k !== 'h' && !/^p:[A-Za-z0-9]{1,64}$/.test(o.k)) continue;
        this.sql.exec('INSERT OR IGNORE INTO ops (seq, cid, dev, k, c, at) VALUES (?, ?, ?, ?, ?, ?)', o.seq, o.cid, o.dev, o.k, o.c, Number(o.at) || Date.now());
      }
      return json({ ok: true, have: this.count() });
    }
    if (body.step === 'end') {
      if (!/^[0-9a-f]{64}$/.test(body.auth ?? '')) return json({ error: 'bad auth' }, 400);
      if (body.count !== this.count()) return json({ error: 'incomplete', have: this.count() }, 409);
      const stub = this.env.INVITES.get(this.env.INVITES.idFromName('invites'));
      for (const r of (body.recovery ?? []).slice(0, MAX_RECS)) {
        if (!RID.test(r.rid ?? '') || typeof r.blob !== 'string' || r.blob.length > 8000) continue;
        const res = await stub.fetch(new Request(`https://invites/recovery/put/${r.rid}`, { method: 'PUT', body: r.blob }));
        if (res.ok) this.noteRecovery(r.rid);
      }
      this.setKv('auth', body.auth!);
      // A new log as far as devices can tell (`epoch`): one that outlived the old hub sends what it holds.
      this.setKv('created', String(Date.now()));
      this.sql.exec("DELETE FROM kv WHERE k = 'importing'");
      return json({ ok: true, ops: this.count() });
    }
    return json({ error: 'bad step' }, 400);
  }

  private count(): number {
    return this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM ops').toArray()[0]?.n ?? 0;
  }

  // ---------- WebSocket sync ----------

  private att(ws: WebSocket): Attachment {
    return ws.deserializeAttachment() as Attachment;
  }

  private send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket closing */
    }
  }

  private maxSeq(): number {
    return this.sql.exec<{ m: number | null }>('SELECT MAX(seq) AS m FROM ops').toArray()[0]?.m ?? 0;
  }

  private page(ws: WebSocket, cursor: number): void {
    const a = this.att(ws);
    const rows = this.sql
      .exec<{ seq: number; k: string; c: string }>(
        "SELECT seq, k, c FROM ops WHERE seq > ? AND (k = 'h' OR k = ?) ORDER BY seq LIMIT ?",
        cursor,
        `p:${a.member}`,
        PAGE,
      )
      .toArray();
    const more = rows.length === PAGE;
    const next = more ? rows[rows.length - 1].seq : Math.max(cursor, this.maxSeq());
    if (!more && !a.ready) ws.serializeAttachment({ ...a, ready: true });
    // `epoch`: which log this is. A device that knew another one (the hub was lost and set up
    // again, or put back from a copy) starts over and sends what it holds.
    this.send(ws, { type: 'ops', ops: rows, cursor: next, more, epoch: this.kv('created') });
    // It has everything: now it can add what waits.
    if (!more && !a.ready && this.waiting(a.member)) this.send(ws, { type: 'mail' });
  }

  private isGone(dev: string): boolean {
    return !!dev && this.sql.exec('SELECT 1 FROM devices WHERE dev = ? AND gone = 1', dev).toArray().length > 0;
  }

  /** A removed device: told so (it forgets the household), and let go. */
  private turnAway(ws: WebSocket): void {
    this.send(ws, { type: 'error', error: 'removed' });
    ws.serializeAttachment({ ...this.att(ws), dev: '' });
    try {
      ws.close(4003, 'removed');
    } catch {
      /* already closed */
    }
  }

  private presenceList() {
    return this.ctx
      .getWebSockets()
      .filter((s) => s.readyState === 1)
      .map((s) => this.att(s))
      .filter((a) => a.dev)
      .map((a) => ({ dev: a.dev, member: a.member, state: a.presence, at: a.presenceAt }));
  }

  private broadcastPresence(): void {
    const list = this.presenceList();
    for (const s of this.ctx.getWebSockets()) this.send(s, { type: 'presence', list });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 2_000_000) return;
    let msg: { type: string; [k: string]: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const a = this.att(ws);

    switch (msg.type) {
      case 'hello': {
        const dev = String(msg.dev ?? '').slice(0, 64);
        const member = String(msg.member ?? '').slice(0, 64);
        if (this.isGone(dev)) return this.turnAway(ws);
        const label = typeof msg.label === 'string' ? msg.label.slice(0, 2000) : null;
        const now = Date.now();
        this.sql.exec(
          'INSERT INTO devices (dev, member, label, first, last) VALUES (?, ?, ?, ?, ?) ON CONFLICT(dev) DO UPDATE SET member = excluded.member, label = COALESCE(excluded.label, devices.label), last = excluded.last',
          dev,
          member,
          label,
          now,
          now,
        );
        ws.serializeAttachment({ ...a, dev, member, ready: false });
        this.page(ws, Number(msg.cursor) || 0);
        this.broadcastPresence();
        break;
      }
      case 'pull':
        this.page(ws, Number(msg.cursor) || 0);
        break;
      case 'push': {
        if (!a.dev || this.isGone(a.dev)) return;
        const ops = Array.isArray(msg.ops) ? (msg.ops as Array<{ cid: string; k: string; c: string }>) : [];
        const acks: Array<[string, number]> = [];
        const fresh: Array<{ seq: number; k: string; c: string }> = [];
        const now = Date.now();
        for (const o of ops.slice(0, 200)) {
          if (typeof o.cid !== 'string' || typeof o.k !== 'string' || typeof o.c !== 'string' || o.c.length > MAX_OP_BYTES) continue;
          if (o.k !== 'h' && !/^p:[A-Za-z0-9]{1,64}$/.test(o.k)) continue;
          const existing = this.sql.exec<{ seq: number }>('SELECT seq FROM ops WHERE dev = ? AND cid = ?', a.dev, o.cid).toArray()[0];
          if (existing) {
            acks.push([o.cid, existing.seq]);
            continue;
          }
          const seq = this.sql
            .exec<{ seq: number }>('INSERT INTO ops (cid, dev, k, c, at) VALUES (?, ?, ?, ?, ?) RETURNING seq', o.cid, a.dev, o.k, o.c, now)
            .toArray()[0].seq;
          acks.push([o.cid, seq]);
          fresh.push({ seq, k: o.k, c: o.c });
        }
        const cursor = this.maxSeq();
        this.send(ws, { type: 'ack', acks, cursor });
        if (fresh.length) {
          for (const other of this.ctx.getWebSockets()) {
            if (other === ws) continue;
            const oa = this.att(other);
            if (!oa.ready) continue;
            const visible = fresh.filter((f) => f.k === 'h' || f.k === `p:${oa.member}`);
            this.send(other, { type: 'ops', ops: visible, cursor });
          }
        }
        break;
      }
      case 'presence': {
        const state = typeof msg.state === 'string' ? msg.state.slice(0, 32) : null;
        ws.serializeAttachment({ ...a, presence: state, presenceAt: Date.now() });
        this.broadcastPresence();
        break;
      }
      case 'ping':
        this.send(ws, { type: 'pong' });
        break;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
    this.broadcastPresence();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  // ---------- push & reminders ----------

  /**
   * One push to one device. A subscription the push service says is gone is forgotten; what
   * became of the send is kept, so the device can say why nothing came (`pushlog`).
   */
  private async push(dev: string, sub: PushSub, payload: string, keys: VapidKeys, subject: string, opts: Parameters<typeof sendPush>[4]): Promise<SendResult> {
    const res = await sendPush(sub, payload, keys, subject, opts);
    if (res.gone) this.sql.exec('DELETE FROM subs WHERE dev = ?', dev);
    if (!res.ok) console.warn(`push refused: status ${res.status} host ${new URL(sub.endpoint).host} ${res.reason ?? ''}`);
    this.setKv(`push:${dev}`, JSON.stringify({ at: Date.now(), status: res.status, ...(res.reason ? { why: res.reason } : {}) }));
    return res;
  }

  private async pushTo(
    members: string[],
    payload: string,
    opts: { urgency?: 'normal' | 'high'; ttl?: number; topic?: string; dev?: string } = {},
  ): Promise<{ sent: number; tried: number; statuses: number[] }> {
    const subs = this.sql.exec<{ dev: string; member: string; sub: string }>('SELECT dev, member, sub FROM subs').toArray();
    const keys = await this.vapidKeys();
    const subject = this.kv('origin') ?? 'mailto:relay@gila-hub.invalid';
    let sent = 0;
    let tried = 0;
    const statuses: number[] = [];
    for (const s of subs) {
      if (!members.includes(s.member)) continue;
      if (opts.dev && s.dev !== opts.dev) continue;
      tried++;
      const res = await this.push(s.dev, JSON.parse(s.sub) as PushSub, payload, keys, subject, opts);
      if (res.ok) sent++;
      else statuses.push(res.status);
    }
    return { sent, tried, statuses };
  }

  private async scheduleAlarm(): Promise<void> {
    const next = this.sql.exec<{ at: number | null }>('SELECT MIN(at) AS at FROM (SELECT at FROM reminders UNION ALL SELECT ring FROM mail WHERE ring IS NOT NULL)').toArray()[0]?.at;
    if (next) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next));
  }

  async alarm(): Promise<void> {
    const due = this.sql
      .exec<{ id: string; members: string; payload: string }>('SELECT id, members, payload FROM reminders WHERE at <= ? ORDER BY at LIMIT 20', Date.now() + 15_000)
      .toArray();
    for (const r of due) this.sql.exec('DELETE FROM reminders WHERE id = ?', r.id);
    await this.pushDue(due.map((r) => ({ id: r.id, members: JSON.parse(r.members) as string[], payload: r.payload })));
    await this.ring();
  }

  /**
   * What came due together, to each phone it's for. A phone whose app understands bundles gets
   * its share as one push (bundle.ts); any other gets them one by one, as before.
   */
  private async pushDue(due: Array<{ id: string; members: string[]; payload: string }>): Promise<void> {
    if (!due.length) return;
    const subs = this.sql.exec<{ dev: string; member: string; sub: string; v: number }>('SELECT dev, member, sub, v FROM subs').toArray();
    const keys = await this.vapidKeys();
    const subject = this.kv('origin') ?? 'mailto:relay@gila-hub.invalid';
    for (const s of subs) {
      const mine = due.filter((r) => r.members.includes(s.member));
      if (!mine.length) continue;
      const sub = JSON.parse(s.sub) as PushSub;
      const sends = s.v >= 2 && mine.length > 1 ? bundles(mine.map((r) => r.payload)).map((payload) => ({ payload, topic: undefined as string | undefined })) : mine.map((r) => ({ payload: r.payload, topic: r.id as string | undefined }));
      for (const one of sends) {
        const res = await this.push(s.dev, sub, one.payload, keys, subject, { urgency: 'high', ttl: 6 * 3600, topic: one.topic });
        if (res.gone) break;
      }
    }
  }
}
