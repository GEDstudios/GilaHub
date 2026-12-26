/**
 * Sealing a letter to us. The relay reads a WhatsApp message in the moment it comes and keeps it
 * only like this: under a public key our devices gave it, whose private half it holds only sealed
 * with our own key. So it can put things in the box and never take them out
 * (src/core/mail.ts opens them; WebCrypto only: ECDH P-256, HKDF, AES-256-GCM).
 */
import { b64u, unb64u } from './webpush';

const enc = new TextEncoder();

/** `aad` ties the letter to its box: the household and the scope. Output: point[65] iv[12] ciphertext. */
export async function sealLetter(pub: string, value: unknown, aad: string): Promise<string> {
  const theirs = await crypto.subtle.importKey('raw', unb64u(pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const once = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs } as unknown as Parameters<SubtleCrypto['deriveBits']>[0], once.privateKey, 256);
  const point = new Uint8Array((await crypto.subtle.exportKey('raw', once.publicKey)) as ArrayBuffer);
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: point, info: enc.encode('gila-hub/mail') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(JSON.stringify(value))));
  const out = new Uint8Array(point.length + iv.length + ct.length);
  out.set(point, 0);
  out.set(iv, point.length);
  out.set(ct, point.length + iv.length);
  return b64u(out);
}

/** Is this from Meta? `X-Hub-Signature-256` is the body's HMAC under the app's secret. */
export async function signedByMeta(secret: string, body: ArrayBuffer, header: string | null): Promise<boolean> {
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '')?.[1];
  if (!hex) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)), body);
}

/** An id as the relay keeps it: enough to know someone again, not to know who they are. */
export async function markOf(secret: string, id: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(`who|${id}`)));
}
