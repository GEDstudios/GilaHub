/**
 * The mailbox: how what we send the hub's WhatsApp contact reaches us without the relay being
 * able to read what it keeps. Each of us has a box, and we share one. A box is a key pair made
 * here: the relay gets the public half (it seals letters with it, worker/mailbox.ts) and keeps
 * the private half for us sealed with our own key (the household's, or mine), so every device
 * that may open a box can, and nobody else.
 */
import { fromB64u, openJSON, sealJSON, toB64u } from './crypto';
import type { Scope } from './model';

const enc = new TextEncoder();
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

/** A box as the relay keeps it. */
export interface Box {
  k: Scope;
  pub: string;
  /** The private half, sealed with that scope's key. */
  priv: string;
}

/** What's in a letter. */
export interface Letter {
  text: string;
  /** When it was written (ms): "tomorrow" is the day after that, whenever it's opened. */
  at: number;
}

/** A letter as it waits: sealed, with who sent it and which folder they picked (null: none). */
export interface SealedLetter {
  id: string;
  k: Scope;
  c: string;
  from: string;
  folder: string | null;
}

const keyAad = (householdId: string, k: Scope) => `${householdId}|${k}|box`;
const mailAad = (householdId: string, k: Scope) => `${householdId}|${k}|mail`;

export async function makeBox(material: string, householdId: string, k: Scope): Promise<Box> {
  const pair = (await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair;
  return {
    k,
    pub: toB64u(await crypto.subtle.exportKey('raw', pair.publicKey)),
    priv: await sealJSON(material, await crypto.subtle.exportKey('jwk', pair.privateKey), keyAad(householdId, k)),
  };
}

export async function openLetter(material: string, householdId: string, box: Box, sealed: string): Promise<Letter> {
  const jwk = await openJSON<JsonWebKey>(material, box.priv, keyAad(householdId, box.k));
  const mine = await crypto.subtle.importKey('jwk', jwk, CURVE, false, ['deriveBits']);
  const raw = fromB64u(sealed);
  const point = raw.slice(0, 65);
  const theirs = await crypto.subtle.importKey('raw', point, CURVE, false, []);
  const base = await crypto.subtle.importKey('raw', await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: point, info: enc.encode('gila-hub/mail') }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(65, 77), additionalData: enc.encode(mailAad(householdId, box.k)) }, key, raw.slice(77));
  return JSON.parse(new TextDecoder().decode(pt)) as Letter;
}
