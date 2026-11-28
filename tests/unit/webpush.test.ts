import { createECDH, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { b64u, encryptPushPayload, generateVapidKeys, sendPush, topicOf, unb64u, vapidAuthorization } from '../../worker/webpush';

const require = createRequire(import.meta.url);
// Independent reference implementation (used by the popular `web-push` package).
const ece = require('http_ece') as { decrypt: (buf: Buffer, params: Record<string, unknown>) => Buffer };

/** Import a raw P-256 private scalar + public point as a WebCrypto ECDH key. */
async function importEcdhPrivate(d: string, pub: string): Promise<CryptoKey> {
  const p = unb64u(pub);
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', d, x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), ext: true };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

describe('Web Push encryption (RFC 8291)', () => {
  it('reproduces the RFC 8291 §5 example exactly', async () => {
    const asPublic = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
    const local = {
      privateKey: await importEcdhPrivate('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', asPublic),
      publicRaw: unb64u(asPublic),
    };
    const body = await encryptPushPayload(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      {
        endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV',
        keys: {
          p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
          auth: 'BTBZMqHH6r4Tts7J_aSIgg',
        },
      },
      { salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'), local },
    );
    expect(b64u(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('is decryptable by an independent implementation (http_ece)', async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const message = JSON.stringify({ k: 'h', c: 'sealed-by-the-household-key', t: 'Milk 🥛' });
    const body = await encryptPushPayload(new TextEncoder().encode(message), {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) },
    });
    const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: b64u(auth) });
    expect(plain.toString('utf8')).toBe(message);
  });
});

describe('VAPID', () => {
  it('signs a verifiable ES256 JWT for the endpoint origin', async () => {
    const keys = await generateVapidKeys();
    const header = await vapidAuthorization('https://web.push.apple.com/QGuQyavXutnMH', keys, 'https://gila.example', 1_800_000_000_000);
    const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
    expect(m).toBeTruthy();
    const [, h, c, sig, k] = m!;
    expect(k).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(unb64u(c)));
    expect(claims).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://gila.example', exp: 1_800_000_000 + 12 * 3600 });
    const pub = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(sig), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});

describe('Sending', () => {
  afterEach(() => vi.unstubAllGlobals());

  const phone = async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    return { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: b64u(new Uint8Array(ua.getPublicKey())), auth: b64u(new Uint8Array(randomBytes(16))) } };
  };

  it('a topic is 32 plain characters whatever names the thing, and the same each time', async () => {
    for (const name of ['test', 'req-0aZ9bY8cX7dW6eV5', 'note-0aZ9bY8cX7dW6eV5', '0aZ9bY8cX7dW6eV5.n3.p']) {
      expect(await topicOf(name)).toMatch(/^[0-9a-f]{32}$/);
      expect(await topicOf(name)).toBe(await topicOf(name));
    }
    expect(await topicOf('a')).not.toBe(await topicOf('b'));
  });

  it('a push refused with its topic goes again without it, and a refusal keeps its reason', async () => {
    const sent: Array<string | null> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string> }) => {
      sent.push(init.headers.Topic ?? null);
      return init.headers.Topic ? new Response('{"reason":"BadWebPushTopic"}', { status: 400 }) : new Response(null, { status: 201 });
    });
    const keys = await generateVapidKeys();
    const res = await sendPush(await phone(), '{"k":"h","c":"x"}', keys, 'https://hub.example', { topic: 'req-1' });
    expect(res.ok).toBe(true);
    expect(sent).toEqual([await topicOf('req-1'), null]);

    vi.stubGlobal('fetch', async () => new Response('{"reason":"BadTtl"}', { status: 400 }));
    expect(await sendPush(await phone(), '{}', keys, 'https://hub.example')).toMatchObject({ ok: false, status: 400, reason: 'BadTtl' });
  });
});
