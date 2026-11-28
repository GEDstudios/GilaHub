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
  if (d && d.type === 'has' && event.ports[0]) event.ports[0].postMessage({ has: PRECACHE.includes(d.path), version: VERSION });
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
const LOOK = {
  reminder: { icon: 'reminder', buzz: [14, 70, 14] },
  urgent: { icon: 'urgent', buzz: [14, 50, 14, 50, 28] },
  ask: { icon: 'ask', buzz: [10, 90, 34] },
  did: { icon: 'did', buzz: [30] },
  back: { icon: 'back', buzz: [22, 60, 22] },
  note: { icon: 'note', buzz: [8, 40, 8] },
  onit: { icon: 'onit', buzz: [12] },
  brief: { icon: 'brief', buzz: [14, 70, 14] },
};

const itemUrl = (url) => /^\/i\/[A-Za-z0-9]+$/.test(url || '');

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
      if (!safari) {
        const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const seen = open.find((c) => c.visibilityState === 'visible' && c.focused);
        if (seen) {
          seen.postMessage({ type: 'push', note, notes, brief: notes.length > 1 ? note : null });
          return;
        }
      }
      const look = lookOf(note);
      await self.registration.showNotification(note.title, {
        body: note.body || '',
        tag: note.tag || undefined,
        renotify: !!note.tag,
        icon: look ? `/icons/n-${look.icon}.png` : '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        timestamp: Date.now(),
        vibrate: look ? look.buzz : [12, 60, 12],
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
                badge: '/icons/badge-96.png',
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
