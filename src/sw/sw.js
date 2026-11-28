/* Gila Hub service worker — offline app shell + private push.
 * Push payloads arrive sealed with the household (or personal) key; this worker
 * opens them with the key stored on this device, so neither the push service nor
 * the relay ever sees what a reminder says. */

// Done / Tomorrow from a notification, without the app (src/sw/act.ts, as self.GilaAct).
try {
  importScripts('/sw-act.js');
} catch {
  /* not built (dev): those buttons open the app instead */
}

const VERSION = '__VERSION__';
// Which build this worker is (the app's Settings shows its own: they should be the same).
const BUILD = '__BUILD_ID__';
const PRECACHE = __PRECACHE__;
const CACHE = `gila-${VERSION}`;
const RUNTIME = 'gila-runtime';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gila-') && k !== CACHE && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// "Is this page's code in your build?" — a page running an older build hears "no" and offers
// Refresh. (iPhone apps often miss the moment the new worker takes over.)
self.addEventListener('message', (event) => {
  const d = event.data;
  if (d && d.type === 'has' && event.ports[0]) event.ports[0].postMessage({ has: PRECACHE.includes(d.path), version: VERSION, build: BUILD });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  // App shell: answer instantly from cache, refresh it in the background.
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match('/');
        const network = fetch(req)
          .then((res) => {
            if (res.ok) cache.put('/', res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
    return;
  }

  // Hashed assets, fonts and icons never change: cache first.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(RUNTIME).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
  }
});

// ---------------------------------------------------------------- push

function fromB64u(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function readSession() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gila-hub');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('meta', 'readonly');
        const get = tx.objectStore('meta').get('session');
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      } catch (e) {
        reject(e);
      }
    };
  });
}

async function openNote(msg) {
  const s = await readSession();
  if (!s) throw new Error('no session');
  const material = msg.k === 'h' ? s.householdKey : msg.k === `p:${s.memberId}` ? s.personalKey : null;
  if (!material) throw new Error('not for me');
  const key = await crypto.subtle.importKey('raw', fromB64u(material), { name: 'AES-GCM' }, false, ['decrypt']);
  const raw = fromB64u(msg.c);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: new TextEncoder().encode(`${s.householdId}|${msg.k}|push`) },
    key,
    raw.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(pt));
}

/**
 * How each kind of note shows on the phone: its own small picture (a coloured tile with our
 * glyph: public/icons/n-*.png), its own short buzz, and the one or two things I'd do about it
 * right there. A phone that offers no buttons (iPhone) just opens it.
 *   reminder  a task came due: Done, and later (an hour on if it has a time, else tomorrow)
 *   ask       my person asks me: I'm on it, Done
 *   did       they did it: OK, when it waits for mine
 */
// (Buzzes are a phone's, felt in a pocket: a couple of hundred ms, not the tap-sized ticks the
// app makes under a finger. Many phones use their own pattern whatever is asked.)
const LOOK = {
  reminder: { icon: 'reminder', buzz: [180, 90, 180] },
  urgent: { icon: 'urgent', buzz: [180, 80, 180, 80, 280] },
  ask: { icon: 'ask', buzz: [120, 120, 260] },
  did: { icon: 'did', buzz: [260] },
  back: { icon: 'back', buzz: [200, 100, 200] },
  note: { icon: 'note', buzz: [100, 80, 100] },
  onit: { icon: 'onit', buzz: [140] },
  brief: { icon: 'brief', buzz: [180, 90, 180] },
};

const itemUrl = (url) => /^\/i\/[A-Za-z0-9]+$/.test(url || '');

/**
 * A note's own picture, drawn here: a square of its colour with its glyph in ink (a task: its
 * folder's colour and icon, the bell on a plain folder) or a letter (from my person: their colour
 * and initial, like a contact's photo). The glyphs are data the build leaves beside the worker
 * (glyphs-app.json, kept on the phone; glyphs-lib.json for an icon picked from the library,
 * fetched once). No canvas here, or anything goes wrong: the kind's ready-made tile stands in.
 */
const HEX = { lemon: '#eaff00', pink: '#fbc6f2', lilac: '#b88efe', sky: '#24d1fe', mint: '#1bb36a', amber: '#efb43d', orange: '#ff9b3d', ink: '#eaff00' };

async function glyphOf(ref) {
  const url = ref.startsWith('x:') ? '/glyphs-lib.json' : '/glyphs-app.json';
  let res = await caches.match(url);
  if (!res) {
    res = await fetch(url);
    if (res.ok) (await caches.open(RUNTIME)).put(url, res.clone());
  }
  const table = await res.json();
  return table[ref.slice(2)] || null;
}

async function tile(face, fallback) {
  if (!face || typeof OffscreenCanvas === 'undefined') return null;
  const S = 192;
  const cv = new OffscreenCanvas(S, S);
  const g = cv.getContext('2d');
  g.fillStyle = HEX[face.c] || HEX.lemon;
  g.fillRect(0, 0, S, S);
  const ref = face.i || (face.t ? '' : fallback);
  if (/^[ix]:/.test(ref)) {
    const glyph = (await glyphOf(ref)) || (await glyphOf(fallback));
    if (!glyph) return null;
    // The glyph (a 256 box) at a little over half the tile, centred.
    g.translate(44, 44);
    g.scale(104 / 256, 104 / 256);
    if (glyph[0]) {
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fill(new Path2D(glyph[0]));
    }
    g.fillStyle = '#0a0a04';
    g.fill(new Path2D(glyph[1]));
  } else {
    const text = face.t || ref;
    if (!text) return null;
    g.fillStyle = '#0a0a04';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = face.t ? '600 96px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : '96px system-ui, "Apple Color Emoji", "Noto Color Emoji", sans-serif';
    g.fillText(text, S / 2, S / 2 + 8);
  }
  const bytes = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

function lookOf(note) {
  const urgent = (note.title || '').startsWith('⚡');
  const kind = note.kind === 'reminder' && urgent ? 'urgent' : note.kind === 'urgent' ? 'urgent' : note.kind;
  // (A note from before notes said their kind: a task's page means a reminder.)
  return LOOK[kind] || (itemUrl(note.url) ? LOOK.reminder : null);
}

function actionsOf(note) {
  if (!itemUrl(note.url)) return [];
  if (note.kind === 'ask')
    return [
      { action: 'onit', title: 'I’m on it' },
      { action: 'done', title: '✓ Done' },
    ];
  if (note.kind === 'did') return note.ok ? [{ action: 'ok', title: '✓ OK' }] : [];
  if (note.kind === 'back' || note.kind === 'onit' || note.kind === 'urgent' || note.kind === 'note') return [];
  return [
    { action: 'done', title: '✓ Done' },
    { action: 'later', title: note.later === 'hour' ? 'In an hour' : 'Tomorrow' },
  ];
}

/** Several things at the same moment (the morning's, mostly) are one note: how many, and which. */
function briefOf(notes) {
  const names = notes.map((n) => (n.title || '').replace(/^⚡\s*/, ''));
  const today = notes.every((n) => n.later !== 'hour');
  const shown = names.slice(0, 4).join(' · ');
  return { kind: 'brief', title: `${notes.length} things ${today ? 'today' : 'now'}`, body: names.length > 4 ? `${shown} +${names.length - 4}` : shown, url: '/', tag: 'brief' };
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      // One sealed note, or a few that came due together ({ b: [...] }): those I can open.
      const notes = [];
      try {
        const msg = event.data ? event.data.json() : null;
        for (const m of msg && Array.isArray(msg.b) ? msg.b : msg ? [msg] : []) {
          try {
            if (m && m.c) notes.push(await openNote(m));
          } catch {
            /* not for me, or not readable here */
          }
        }
      } catch {
        /* show the generic note */
      }
      const note = notes.length > 1 ? briefOf(notes) : { title: 'Gila Hub', body: 'Something needs you.', url: '/', ...(notes[0] || {}) };
      // Looking at the app right now: it shows there (with its doorbell), not over it. Not on
      // Safari, which wants every push to show a notification.
      const safari = /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);
      // (A test is to see and hear what the phone itself does: always its own notification.)
      if (!safari && note.kind !== 'test') {
        const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const seen = open.find((c) => c.visibilityState === 'visible' && c.focused);
        if (seen) {
          seen.postMessage({ type: 'push', note, notes, brief: notes.length > 1 ? note : null });
          return;
        }
      }
      const look = lookOf(note) || LOOK.reminder;
      let picture = null;
      try {
        picture = await tile(note.face, look === LOOK.urgent ? 'i:urgent' : 'i:bell');
      } catch {
        /* the ready-made tile, then */
      }
      await self.registration.showNotification(note.title, {
        body: note.body || '',
        // Each one sounds as it comes (a new one of the same thing takes the old one's place and
        // says so again); never quiet.
        tag: note.tag || `n-${Date.now()}`,
        renotify: true,
        silent: false,
        icon: picture || `/icons/n-${look.icon}.png`,
        // The small mark by the clock: what kind it is (a bell, a hand, a tick), not our letter.
        badge: `/icons/b-${look.icon}.png`,
        timestamp: Date.now(),
        vibrate: look.buzz,
        // An urgent one stays until it's seen to (where the phone or computer allows).
        requireInteraction: look === LOOK.urgent,
        actions: notes.length > 1 ? [] : actionsOf(note),
        data: { url: note.url || '/' },
      });
    })(),
  );
});

const ACTS = ['done', 'ok', 'later', 'onit'];

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const base = (event.notification.data && event.notification.data.url) || '/';
  const act = ACTS.includes(event.action) ? event.action : null;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = all.find((c) => new URL(c.url).origin === location.origin);
      if (act) {
        // Its own button: done right here, without opening the app.
        const id = (/^\/i\/([A-Za-z0-9]+)/.exec(base) || [])[1];
        if (id && client) {
          // The app is open somewhere (maybe in the background): it does it, quietly.
          client.postMessage({ type: 'act', act, id });
          return;
        }
        if (id && self.GilaAct) {
          try {
            const r = await self.GilaAct.act(act, id);
            if (r && r.did) {
              await self.registration.showNotification(`✓ ${r.title}`, {
                body: r.said || 'Done',
                tag: `${id}-ok`,
                silent: true,
                icon: '/icons/n-did.png',
                badge: '/icons/b-did.png',
                data: { url: base },
              });
              // It only says so: gone again in a moment.
              await new Promise((r2) => setTimeout(r2, 4000));
              const shown = await self.registration.getNotifications({ tag: `${id}-ok` });
              shown.forEach((n) => n.close());
            }
            return;
          } catch {
            /* fall through: open it and let the app do it */
          }
        }
      }
      const url = act ? `${base}?do=${act}` : base;
      if (client) {
        await client.focus();
        client.postMessage({ type: 'navigate', url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
