/**
 * Gila Hub relay — one free Cloudflare Worker:
 *   /api/health               liveness (the app uses it to detect a relay)
 *   /api/h/:household/*       per-household Durable Object (sync, push, reminders, invites,
 *                             the sealed log for looking back and for the off-site copy)
 *   /api/invite/:id           claim a pairing invite (one-time)
 *   /api/recovery/:id         fetch a recovery copy (sealed with the person's recovery code)
 *   /api/whatsapp             what's sent to the hub's WhatsApp contact (Meta calls it)
 *   /api/privacy              what that contact does with it, in plain words (Meta asks for the address)
 *   everything else           the PWA (static assets, SPA fallback)
 */
import { Household, type Env } from './household';
import { Invites } from './invites';
import { signedByMeta } from './mailbox';
import { privacyPage } from './privacy';
import { configured, WhatsApp } from './whatsapp';

export { Household, Invites, WhatsApp };

/** What to type as the "verify token" on Meta's side. It proves nothing: the signature on each call does. */
const VERIFY = 'gila-hub';

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'geolocation=(), microphone=(), camera=()',
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, app: 'gila-hub', v: 1 }, { headers: { 'cache-control': 'no-store', ...SECURITY_HEADERS } });
    }

    const hh = url.pathname.match(/^\/api\/h\/([A-Za-z0-9_-]{16,64})\/[a-z]+$/);
    if (hh) {
      const stub = env.HOUSEHOLD.get(env.HOUSEHOLD.idFromName(hh[1]));
      return stub.fetch(req);
    }

    if (/^\/api\/(?:invite|recovery)\/[A-Za-z0-9_-]{16,64}$/.test(url.pathname)) {
      const stub = env.INVITES.get(env.INVITES.idFromName('invites'));
      return stub.fetch(req);
    }

    if (url.pathname === '/api/privacy') return privacyPage(SECURITY_HEADERS);
    if (url.pathname === '/api/whatsapp' && configured(env)) return whatsapp(req, url, env);

    if (url.pathname.startsWith('/api/')) return Response.json({ error: 'not found' }, { status: 404 });

    const res = await env.ASSETS.fetch(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
    if (url.pathname === '/sw.js' || url.pathname === '/' || url.pathname.endsWith('.html')) headers.set('cache-control', 'no-cache');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
} satisfies ExportedHandler<Env>;

async function whatsapp(req: Request, url: URL, env: Env): Promise<Response> {
  const text = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain', ...SECURITY_HEADERS } });
  if (req.method === 'GET') {
    // Meta asks once, when the address is set: is this yours?
    const q = url.searchParams;
    const challenge = q.get('hub.challenge') ?? '';
    return q.get('hub.verify_token') === VERIFY && /^[\w-]{1,200}$/.test(challenge) ? text(challenge, 200) : text('no', 403);
  }
  if (req.method !== 'POST' || Number(req.headers.get('content-length') ?? 0) > 3_500_000) return text('no', 400);
  const body = await req.arrayBuffer();
  if (!(await signedByMeta(env.WA_SECRET!, body, req.headers.get('x-hub-signature-256')))) return text('no', 403);
  try {
    await env.WHATSAPP.get(env.WHATSAPP.idFromName('whatsapp')).receive(JSON.parse(new TextDecoder().decode(body)));
    return text('ok', 200);
  } catch (e) {
    console.warn(`whatsapp not taken in: ${(e as Error).name}`);
    return text('again', 500);
  }
}
