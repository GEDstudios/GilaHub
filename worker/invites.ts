import { DurableObject } from 'cloudflare:workers';

const TTL_MS = 30 * 60 * 1000;

/**
 * Short-lived pairing invites. Each blob is sealed with a key stretched from the
 * 8-symbol code, which never reaches the server. Claimed invites are deleted.
 *
 * Also recovery copies: a person's keys sealed with a key stretched from their 20-symbol
 * recovery code (which never reaches the server either), kept under an id derived from it,
 * until a newer code replaces it.
 */
export class Invites extends DurableObject {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS invites (iid TEXT PRIMARY KEY, blob TEXT NOT NULL, exp INTEGER NOT NULL)');
    // Recovery copies: a person's keys sealed with their recovery code. Kept until replaced.
    this.sql.exec('CREATE TABLE IF NOT EXISTS recovery (rid TEXT PRIMARY KEY, blob TEXT NOT NULL, at INTEGER NOT NULL)');
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    this.sql.exec('DELETE FROM invites WHERE exp < ?', now);

    const put = url.pathname.match(/^\/put\/([A-Za-z0-9_-]{16,64})$/);
    if (put && req.method === 'PUT') {
      const blob = await req.text();
      this.sql.exec(
        'INSERT INTO invites (iid, blob, exp) VALUES (?, ?, ?) ON CONFLICT(iid) DO UPDATE SET blob = excluded.blob, exp = excluded.exp',
        put[1],
        blob,
        now + TTL_MS,
      );
      return Response.json({ ok: true, expires: now + TTL_MS });
    }

    // A recovery copy: kept (not single-use), replacing the person's previous one.
    const keep = url.pathname.match(/^\/recovery\/put\/([A-Za-z0-9_-]{16,64})$/);
    if (keep && req.method === 'PUT') {
      const old = url.searchParams.get('old');
      const blob = await req.text();
      this.sql.exec('INSERT INTO recovery (rid, blob, at) VALUES (?, ?, ?) ON CONFLICT(rid) DO UPDATE SET blob = excluded.blob, at = excluded.at', keep[1], blob, now);
      if (old && old !== keep[1]) this.sql.exec('DELETE FROM recovery WHERE rid = ?', old);
      return Response.json({ ok: true });
    }
    // A household's own recovery copies, for its off-site copy (asked by its Durable Object only:
    // the worker routes nothing here from outside).
    if (url.pathname === '/recovery/list' && req.method === 'POST') {
      const { rids } = (await req.json()) as { rids: string[] };
      const rows = (Array.isArray(rids) ? rids : [])
        .slice(0, 64)
        .flatMap((rid) => this.sql.exec<{ rid: string; blob: string; at: number }>('SELECT rid, blob, at FROM recovery WHERE rid = ?', String(rid)).toArray());
      return Response.json({ rows });
    }
    const fetchRec = url.pathname.match(/^\/api\/recovery\/([A-Za-z0-9_-]{16,64})$/);
    if (fetchRec && req.method === 'GET') {
      const row = this.sql.exec<{ blob: string }>('SELECT blob FROM recovery WHERE rid = ?', fetchRec[1]).toArray()[0];
      if (!row) return Response.json({ error: 'not found' }, { status: 404 });
      return Response.json({ blob: row.blob }, { headers: { 'cache-control': 'no-store' } });
    }

    const get = url.pathname.match(/^\/api\/invite\/([A-Za-z0-9_-]{16,64})$/);
    if (get && req.method === 'GET') {
      const row = this.sql.exec<{ blob: string }>('SELECT blob FROM invites WHERE iid = ?', get[1]).toArray()[0];
      if (!row) return Response.json({ error: 'not found' }, { status: 404 });
      this.sql.exec('DELETE FROM invites WHERE iid = ?', get[1]);
      return Response.json({ blob: row.blob }, { headers: { 'cache-control': 'no-store' } });
    }

    return Response.json({ error: 'not found' }, { status: 404 });
  }
}
