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
// The app's own fonts, by family, for the card the worker draws (`card`).
const FONTS = __FONTS__;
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

let fontsLoading = null;
/** The app's fonts, in this worker, for drawing (once per waking; without them the card isn't drawn). */
function loadFonts() {
  fontsLoading ??= (async () => {
    if (typeof FontFace === 'undefined' || !self.fonts) return false;
    let serif = false;
    for (const [family, url] of Object.entries(FONTS)) {
      if (!url) continue;
      try {
        let res = await caches.match(url);
        if (!res) {
          res = await fetch(url);
          if (res.ok) (await caches.open(RUNTIME)).put(url, res.clone());
        }
        const face = new FontFace(family, await res.arrayBuffer(), { weight: '200 800' });
        await face.load();
        self.fonts.add(face);
        if (family === 'Gila Serif') serif = true;
      } catch {
        /* that family falls back */
      }
    }
    return serif;
  })();
  return fontsLoading;
}

const SERIF = '"Gila Serif", "Gila Serif He", Georgia, serif';
const SANS = '"Gila Sans", "Gila Sans He", system-ui, sans-serif';

/** Words broken into at most `max` lines of `width`, the last one cut with an ellipsis. */
function linesOf(g, text, width, max) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const out = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (!line || g.measureText(next).width <= width) {
      line = next;
      continue;
    }
    out.push(line);
    line = words[i];
    if (out.length === max - 1) {
      line = words.slice(i).join(' ');
      break;
    }
  }
  if (line) out.push(line);
  let last = out[out.length - 1] ?? '';
  if (g.measureText(last).width > width) {
    while (last.length > 1 && g.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    out[out.length - 1] = `${last.trimEnd()}…`;
  }
  return out;
}

/**
 * The picture a phone shows when the notification is opened out: the thing itself, as it is in
 * the app. A task is its card in its folder's colour (my person's, when it's from them): its
 * tick ring, its name in the serif, and under it its folder's mark with when and where; a line
 * over the name says what my person did ("Hila asks", "Hila added to Shopping"). A note is a
 * sticky with its words; the week's question, and my person's answer to it, the same on their colour.
 * Hebrew reads from the right. Nothing drawable (no canvas, no fonts): no picture, and the
 * notification is as it was.
 */
async function card(note, fallbackGlyph) {
  const kind = note.kind;
  const task = itemUrl(note.url) && (kind === 'reminder' || kind === 'ask' || kind === 'did' || kind === 'back' || kind === 'added' || !kind);
  // The week's question, and my person's answer to it, are words on paper, as a note is.
  const paper = kind === 'note' || kind === 'question' || kind === 'answer';
  if ((!task && !paper && kind !== 'test') || typeof OffscreenCanvas === 'undefined') return null;
  if (!(await loadFonts())) return null;
  const W = 1080;
  const H = 540;
  const PAD = 72;
  const INK = '#0a0a04';
  const cv = new OffscreenCanvas(W, H);
  const g = cv.getContext('2d');
  const sticky = paper;
  g.fillStyle = kind === 'note' ? HEX.lemon : hexOf(note.face && note.face.c);
  g.fillRect(0, 0, W, H);

  // From my person, the bold line is who and what, and the task is the text; a reminder (or a
  // test) is named by its own title, with when and where under it.
  const fromThem = kind === 'ask' || kind === 'did' || kind === 'back' || kind === 'added' || sticky;
  const over = fromThem ? `${note.title || ''}${note.ok ? ' · OK?' : ''}` : '';
  const name = (fromThem ? note.body : note.title || '').replace(/^⚡\s*/, '').replace(/ · OK\?$/, '');
  const under = fromThem ? '' : note.body || '';
  const rtl = /[\u0590-\u05FF]/.test(name);
  g.direction = rtl ? 'rtl' : 'ltr';
  g.textAlign = rtl ? 'right' : 'left';
  g.textBaseline = 'alphabetic';
  const RING = sticky ? 0 : 96;
  const GAP = sticky ? 0 : 40;
  const width = W - PAD * 2 - RING - GAP;
  const x = rtl ? W - PAD - RING - GAP : PAD + RING + GAP;

  const size = sticky ? 76 : 96;
  g.font = `500 ${size}px ${SERIF}`;
  const lines = linesOf(g, name, width, sticky ? 3 : 2);
  const lineH = Math.round(size * 1.08);
  const overH = over ? 40 + 18 : 0;
  const underH = under ? 22 + 48 : 0;
  const block = overH + lines.length * lineH + underH;
  let y = Math.round((H - block) / 2);

  if (over) {
    g.font = `700 40px ${SANS}`;
    g.fillStyle = 'rgba(10,10,4,0.62)';
    g.fillText(over, x, y + 36);
    y += overH;
  }
  const top = y;
  g.font = `500 ${size}px ${SERIF}`;
  g.fillStyle = INK;
  for (const l of lines) {
    g.fillText(l, x, y + Math.round(size * 0.82));
    y += lineH;
  }
  if (!sticky) {
    // Its tick: a ring beside the first line (ticked, when it's told as done).
    const cx = rtl ? W - PAD - RING / 2 : PAD + RING / 2;
    const cy = top + lineH / 2;
    g.lineWidth = 6;
    g.strokeStyle = INK;
    g.beginPath();
    g.arc(cx, cy, RING / 2 - 3, 0, Math.PI * 2);
    g.stroke();
    if (kind === 'did' && !note.ok) {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(cx - 20, cy + 2);
      g.lineTo(cx - 5, cy + 17);
      g.lineTo(cx + 22, cy - 15);
      g.stroke();
    }
  }
  if (under) {
    y += 22;
    // Its folder's mark, then when and where.
    const ref = (note.face && note.face.i) || fallbackGlyph;
    const M = 52;
    let tx = x;
    try {
      const glyph = /^[ix]:/.test(ref) ? (await glyphOf(ref)) || (await glyphOf(fallbackGlyph)) : null;
      if (glyph) {
        g.save();
        g.translate(rtl ? x - M : x, y - 2);
        g.scale(M / 256, M / 256);
        if (glyph[0]) {
          g.fillStyle = 'rgba(255,255,255,0.6)';
          g.fill(new Path2D(glyph[0]));
        }
        g.fillStyle = INK;
        g.fill(new Path2D(glyph[1]));
        g.restore();
        tx = rtl ? x - M - 14 : x + M + 14;
      } else if (ref && !/^[ix]:/.test(ref)) {
        g.font = `44px ${SANS}`;
        g.fillStyle = INK;
        g.fillText(ref, x, y + 40);
        tx = rtl ? x - 62 : x + 62;
      }
    } catch {
      /* no mark: the words alone */
    }
    g.font = `500 40px ${SANS}`;
    g.fillStyle = 'rgba(10,10,4,0.72)';
    g.fillText(linesOf(g, under, width - 70, 1)[0] || '', tx, y + 40);
  }
  return pngUrl(cv);
}

// An iPhone, an iPad, or Safari on a Mac. Told by the device, not by "Safari" in the name: an
// app installed to the Home Screen doesn't say it.
const UA = navigator.userAgent;
const APPLE = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && /AppleWebKit/.test(UA) && !/Chrome|Chromium|Edg\//.test(UA));

const itemUrl = (url) => /^\/i\/[A-Za-z0-9]+$/.test(url || '');

/**
 * A note's own picture, drawn here: a square of its colour with its glyph in ink (a task: its
 * folder's colour and icon, the bell on a plain folder) or a letter (from my person: their colour
 * and initial, like a contact's photo). The glyphs are data the build leaves beside the worker
 * (glyphs-app.json, kept on the phone; glyphs-lib.json for an icon picked from the library,
 * fetched once). No canvas here, or anything goes wrong: the app's icon stands in.
 */
const HEX = {
  lemon: '#eaff00', pink: '#fbc6f2', lilac: '#b88efe', sky: '#24d1fe', mint: '#1bb36a', amber: '#efb43d',
  'pale-lemon': '#f7ffcf', 'pale-pink': '#f5daf0', 'pale-lilac': '#e5d9ff', 'pale-sky': '#b1ebff', 'pale-mint': '#b9efcb', 'pale-amber': '#f9dca9',
  gray: '#dddcd6', white: '#ffffff',
  peach: '#fcccc6', aqua: '#b0e6e1', powder: '#c5dbff', butter: '#fff3b0', lavender: '#dcd4ff', sand: '#f0dfc8', sage: '#cfe6c3', orange: '#ff9b3d', ink: '#eaff00',
};
/** A colour's value: one of the palette's by its name, or one of our own making ("#rrggbb") as it is. */
const hexOf = (c) => HEX[c] || (/^#[0-9a-f]{6}$/i.test(c || '') ? c : HEX.lemon);

/** A canvas as a picture a notification can carry. */
async function pngUrl(cv) {
  const bytes = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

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
  g.fillStyle = hexOf(face.c);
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
  return pngUrl(cv);
}

/** Each kind's small mark for the status bar (public/icons/b-*.png). */
const KINDS = ['reminder', 'urgent', 'ask', 'did', 'back', 'note', 'onit', 'brief', 'added', 'question', 'answer'];

function kindOf(note) {
  if (note.kind === 'urgent' || (note.kind === 'reminder' && (note.title || '').startsWith('⚡'))) return 'urgent';
  // (A test, or a note from before notes said their kind, shows as a reminder.)
  return KINDS.includes(note.kind) ? note.kind : 'reminder';
}

/**
 * The one or two things I'd do about it, right on it (a phone that offers no buttons just opens it):
 *   reminder  Done, and later (an hour on if it has a time, else tomorrow)
 *   ask       I'm on it, Done
 *   did       OK, when it waits for mine
 *   added     nothing: it's news, not a question
 */
function actionsOf(note) {
  if (!itemUrl(note.url)) return [];
  if (note.kind === 'ask')
    return [
      { action: 'onit', title: 'I’m on it' },
      { action: 'done', title: '✓ Done' },
    ];
  if (note.kind === 'did') return note.ok ? [{ action: 'ok', title: '✓ OK' }] : [];
  if (note.kind === 'back' || note.kind === 'onit' || note.kind === 'urgent' || note.kind === 'note' || note.kind === 'added' || note.kind === 'question' || note.kind === 'answer') return [];
  return [
    { action: 'done', title: '✓ Done' },
    { action: 'later', title: note.later === 'hour' ? 'In an hour' : 'Tomorrow' },
  ];
}

/** Several things at the same moment (the morning's, mostly), while I'm looking at the app: one card there, how many and which. */
function briefOf(notes) {
  const names = notes.map((n) => (n.title || '').replace(/^⚡\s*/, ''));
  const today = notes.every((n) => n.later !== 'hour');
  const shown = names.slice(0, 4).join(' · ');
  return { kind: 'brief', title: `${notes.length} things ${today ? 'today' : 'now'}`, body: names.length > 4 ? `${shown} +${names.length - 4}` : shown, url: '/', tag: 'brief' };
}

/** `p`, or `fallback` when it hasn't answered in `ms`: a push must show something, whatever stalls. */
const within = (p, ms, fallback) => Promise.race([p.catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);

/** What became of the last push, for Settings to say (About): when it came, and whether it showed. */
const logPush = (shown, why) =>
  within(
    caches.open(RUNTIME).then((c) => c.put('/__last-push', new Response(JSON.stringify({ at: Date.now(), shown, ...(why ? { why: String(why).slice(0, 80) } : {}) })))),
    1000,
  );

/** The sealed notes of a push I can open: one, or a few that came due together ({ b: [...] }). */
async function openAll(msg) {
  const notes = [];
  for (const m of msg && Array.isArray(msg.b) ? msg.b : msg ? [msg] : []) {
    try {
      if (m && m.c) notes.push(await openNote(m));
    } catch {
      /* not for me, or not readable here */
    }
  }
  return notes;
}

/** One thing twice in a push (a reminder that waited, and its "again") is one notification: the later one. */
function onePerTag(notes) {
  const last = new Map(notes.map((n, i) => [n.tag || i, n]));
  return [...last.values()];
}

/**
 * One note as the phone's own notification. `at` is its time (the phone lists the newest first)
 * and `quiet` is for one that comes along with another that already sounded. Says nothing when
 * all is well, else what went wrong and whether it showed all the same.
 */
async function show(note, at, quiet) {
  const plain = {
    body: note.body || '',
    // A new one of the same thing takes the old one's place and says so again. A test is always
    // a new one, so it alerts as a first would.
    tag: note.kind === 'test' ? `test-${at}` : note.tag || `n-${at}`,
    data: { url: note.url || '/' },
    ...(quiet ? { silent: true } : {}),
  };
  let all = plain;
  // Apple's show no picture, mark or button of ours, and a worker woken there with the app
  // closed may never finish drawing one: the plain notification, at once.
  if (!APPLE) {
    const kind = kindOf(note);
    const mark = kind === 'urgent' ? 'i:urgent' : 'i:bell';
    const picture = await within(tile(note.face || { c: 'lemon' }, mark), 2500, null);
    const opened = await within(card(note, mark), 2500, null);
    all = {
      ...plain,
      renotify: !quiet,
      silent: quiet,
      icon: picture || '/icons/icon-192.png',
      // Opened out, the thing itself: its card (see `card`).
      ...(opened ? { image: opened } : {}),
      // The small mark by the clock: what kind it is (a bell, a hand, a tick), not our letter.
      badge: `/icons/b-${kind}.png`,
      timestamp: at,
      // An urgent one stays until it's seen to (where the phone or computer allows).
      requireInteraction: kind === 'urgent',
      actions: actionsOf(note),
    };
  }
  try {
    await self.registration.showNotification(note.title, all);
    return null;
  } catch (e) {
    // Something in the dressing was refused: the words alone, rather than nothing.
    return self.registration.showNotification(note.title, plain).then(
      () => ({ shown: true, why: e }),
      (e2) => ({ shown: false, why: e2 }),
    );
  }
}

/**
 * Ask an open page to add it: it says at once that it will, then what it added. One that's frozen
 * in the background never answers (null): then it's ours to do.
 */
const pageTakes = (client) =>
  new Promise((resolve) => {
    const ch = new MessageChannel();
    let slow = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = (e) => {
      clearTimeout(slow);
      if (e.data.added) resolve(e.data.added);
      else slow = setTimeout(() => resolve([]), 20_000);
    };
    client.postMessage({ type: 'mail' }, [ch.port2]);
  });

/**
 * "There's mail" (the only push that isn't a sealed note: it says nothing else): something we
 * sent the hub's WhatsApp contact. Added right here, and said quietly, for a push must show
 * something; WhatsApp itself already said it's in.
 */
async function collect() {
  const open = await within(self.clients.matchAll({ type: 'window', includeUncontrolled: true }), 2000, []);
  let added = null;
  for (const c of open) {
    added = await pageTakes(c);
    // I'm looking at it: the page says so itself.
    if (added && c.visibilityState === 'visible') return logPush(true);
    if (added) break;
  }
  if (!added) added = self.GilaAct && self.GilaAct.mail ? await within(self.GilaAct.mail(), 25_000, []) : [];
  const one = added.length === 1 ? added[0] : null;
  const where = added.length && added.every((a) => a.where === added[0].where) ? added[0].where : '';
  await self.registration.showNotification(one ? one.title : added.length ? `${added.length} things` : 'Gila Hub', {
    body: ['From WhatsApp', where].filter(Boolean).join(' · '),
    tag: 'mail',
    silent: true,
    icon: '/icons/icon-192.png',
    badge: '/icons/b-added.png',
    data: { url: one ? `/i/${one.id}` : '/' },
  });
  await logPush(true);
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let msg = null;
      try {
        msg = event.data ? event.data.json() : null;
      } catch {
        /* show the generic note */
      }
      if (msg && msg.mail) return collect();
      const notes = await within(openAll(msg), 4000, []);
      const some = notes.length ? notes.map((n) => ({ title: 'Gila Hub', url: '/', ...n })) : [{ title: 'Gila Hub', body: 'Something needs you.', url: '/' }];
      // Looking at the app right now: it shows there (with its doorbell), not over it. Never on
      // Apple's: there every push must show a notification (a few that don't, and the phone
      // stops delivering), and a suspended app can still say it's in front.
      // (A test is to see and hear what the phone itself does: always its own notification.)
      if (!APPLE && some[0].kind !== 'test') {
        const open = await within(self.clients.matchAll({ type: 'window', includeUncontrolled: true }), 2000, []);
        const seen = open.find((c) => c.visibilityState === 'visible' && c.focused);
        if (seen) {
          const brief = notes.length > 1 ? briefOf(notes) : null;
          seen.postMessage({ type: 'push', note: brief || some[0], notes, brief });
          await logPush(true);
          return;
        }
      }
      // Each thing is its own notification, to tick, put off or swipe away by itself. They came
      // together, so the phone alerts once: the first one sounds, the rest arrive quietly under it.
      const now = Date.now();
      let shown = true;
      let why = notes.length ? '' : 'unread';
      for (const [i, note] of onePerTag(some).entries()) {
        const e = await show(note, now - i, i > 0);
        if (e) {
          why = e.why;
          shown = shown && e.shown;
        }
      }
      await logPush(shown, why);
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
                icon: '/icons/icon-192.png',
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
