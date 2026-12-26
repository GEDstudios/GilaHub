// End-to-end: two people, two browsers, one local relay (wrangler dev).
// Pairs Guy and Hila, checks live sync both ways, smart routing, that
// "Only me" items never reach the partner, and the shared Ideas list; then going back in time and
// the off-site copy (put into a second, empty relay). Saves screenshots for review.
//
// Usage: npm run e2e            (builds, starts `wrangler dev`, runs, stops)
//        E2E_URL=http://… npm run e2e   (use an already running relay)
import { spawn, execSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.E2E_SHOTS ?? resolve(root, 'tests/e2e/.out');
mkdirSync(shots, { recursive: true });

const PORT = 8790;
let url = process.env.E2E_URL;
let server;

// WhatsApp's own side, as the relay sees it: what it's asked to send is kept here instead of sent.
const wa = { secret: 'e2e-secret', phone: '1000', said: [], server: null };

function log(...a) {
  console.log('·', ...a);
}

async function waitFor(fn, ms = 15000, label = 'condition') {
  const start = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* retry */
    }
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

if (!url) {
  log('building…');
  execSync('npx vite build', { cwd: root, stdio: 'inherit' });
  wa.server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.method === 'POST') wa.said.push(JSON.parse(body));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(req.method === 'POST' ? { messages: [{ id: 'out' }] } : { display_phone_number: '+1 555-010-0000' }));
    });
  });
  await new Promise((r) => wa.server.listen(0, '127.0.0.1', r));
  const vars = { WA_TOKEN: 'e2e-token', WA_PHONE_ID: wa.phone, WA_SECRET: wa.secret, WA_API: `http://127.0.0.1:${wa.server.address().port}`, WA_HOLD_MS: '6000' };
  log('starting wrangler dev…');
  server = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--show-interactive-dev-session=false', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], {
    cwd: root,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let out = '';
  server.stdout.on('data', (d) => (out += d));
  server.stderr.on('data', (d) => (out += d));
  url = `http://127.0.0.1:${PORT}`;
  try {
    await waitFor(async () => (await fetch(`${url}/api/health`)).ok, 90000, 'relay');
  } catch (e) {
    console.error(out);
    throw e;
  }
}
log('relay at', url);

const browser = await chromium.launch();
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const guyCtx = await browser.newContext(phone);
const hilaCtx = await browser.newContext(phone);
const guy = await guyCtx.newPage();
const hila = await hilaCtx.newPage();
for (const [name, p] of [
  ['guy', guy],
  ['hila', hila],
]) {
  p.on('pageerror', (e) => console.error(`[${name}] page error:`, e.message));
  p.on('console', (m) => m.type() === 'error' && console.error(`[${name}]`, m.text()));
}
const shot = (p, name) => p.screenshot({ path: resolve(shots, `${name}.png`) });

/** The +, then what to make: 'task' (or a thing to buy), 'project' or 'note'. */
async function plus(p, what = 'task') {
  await p.locator('.fab').first().click();
  await p.locator(`.addmenu__item--${what}`).click();
}

/** Add through the black + (the only way to add): write on the card, Enter adds it and closes. The same in every folder. */
async function addVia(p, lines) {
  for (const line of lines) {
    await plus(p);
    await p.locator('.composer__input').waitFor({ timeout: 5000 });
    await p.locator('.composer__input').fill(line);
    await p.locator('.composer__input').press('Enter');
    await p.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await p.waitForTimeout(250);
  }
}
/** Whose phone this is (their member id, from the session it keeps). */
const memberOf = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('gila-hub');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const get = r.result.transaction('meta', 'readonly').objectStore('meta').get('session');
          get.onsuccess = () => resolve(get.result?.memberId ?? null);
          get.onerror = () => reject(get.error);
        };
      }),
  );

/** On Today, what my person asked waits in its colour card (Us): open it (if it's there and shut). */
async function openAsks(p) {
  const card = p.locator('.wcard[data-card="asks"]:not(.is-open) .wcard__face');
  try {
    await card.waitFor({ timeout: 8000 });
    await card.click();
  } catch {
    // No card (or already open).
  }
}
/** Into a task from its row, as on a phone: two taps on its name (the first writes it, the second goes in). */
async function into(p, row) {
  const name = row.locator(':scope > .row__body .row__title');
  await name.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(250);
  const b = await name.boundingBox();
  const at = [b.x + Math.min(20, b.width / 2), b.y + b.height / 2];
  await p.touchscreen.tap(...at);
  await p.waitForTimeout(120);
  await p.touchscreen.tap(...at);
}
/** A finger dragging a row sideways by dx (right is positive), as a phone's touch would. */
async function swipeRow(p, ctx, row, dx) {
  await row.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(250);
  const r = await row.boundingBox();
  const cdp = await ctx.newCDPSession(p);
  const x = r.x + 60;
  const y = r.y + r.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 12, y, id: 1 }] });
    await p.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(500);
  await cdp.detach();
}
/** A finger pulling the sheet on top down by its handle, dy pixels, and letting go. */
async function pullSheet(p, ctx, dy) {
  const r = await p.locator('.sheet:not(.is-closing) .sheet__handle').last().boundingBox();
  const cdp = await ctx.newCDPSession(p);
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 12, id: 1 }] });
    await p.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(500);
  await cdp.detach();
}
/**
 * A finger holding a row (by its title), then moving through `legs` ([dx, dy, pause ms] from where
 * it is), then letting go.
 */
async function dragRow(p, ctx, title, legs) {
  const at = await p.evaluate((t) => {
    for (const li of document.querySelectorAll('li.row[data-id]')) {
      const own = [...li.querySelectorAll('.row__title')].find((e) => e.closest('li.row') === li);
      if (own && own.textContent === t) {
        li.scrollIntoView({ block: 'center' });
        const r = own.getBoundingClientRect();
        return { x: r.x + 60, y: r.y + r.height / 2 };
      }
    }
    return null;
  }, title);
  if (!at) throw new Error(`no row “${title}”`);
  await p.waitForTimeout(250);
  const cdp = await ctx.newCDPSession(p);
  let { x, y } = at;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await p.waitForTimeout(450);
  for (const [dx, dy, pause = 0] of legs) {
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10, id: 1 }] });
      await p.waitForTimeout(24);
    }
    x += dx;
    y += dy;
    if (pause) await p.waitForTimeout(pause);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(900);
  await cdp.detach();
}
/** The tasks on the page as an outline: "A B(C D) E" (subtasks unfolded in brackets, folded ones as a count). */
function outline(p) {
  return p.evaluate(() => {
    const out = [];
    for (const li of document.querySelectorAll('li.row[data-id]:not(.row--nested)')) {
      const own = [...li.querySelectorAll('.row__title')].find((e) => e.closest('li.row') === li);
      const kids = [...li.querySelectorAll(':scope > .rows--sub > li.row')].map((k) => k.querySelector('.row__title')?.textContent);
      const count = li.querySelector('.meta--fold')?.textContent?.trim();
      out.push(`${own?.textContent}${kids.length ? `(${kids.join(' ')})` : count ? `[${count}]` : ''}`);
    }
    return out.join(' ');
  });
}
let failures = 0;
const check = async (label, fn) => {
  try {
    await fn();
    log('✓', label);
  } catch (e) {
    failures++;
    console.error('✗', label, '—', e.message.split('\n').slice(0, 3).join(' | '));
    await shot(guy, `FAIL-${failures}-guy`).catch(() => {});
    await shot(hila, `FAIL-${failures}-hila`).catch(() => {});
  }
};

try {
  // ---------- Guy starts the household
  await guy.goto(url);
  await guy.waitForTimeout(1200);
  await shot(guy, '01-welcome');
  await guy.getByRole('button', { name: /get started/i }).click();
  await guy.getByLabel('Your name').fill('Guy');
  await guy.getByRole('radio', { name: 'sky' }).click();
  await shot(guy, '02-name');
  await guy.getByRole('button', { name: /^next/i }).click();
  await guy.getByRole('button', { name: /home shopping/i }).click();
  await shot(guy, '02b-projects');
  await guy.getByRole('button', { name: /start with 4 folders/i }).click();
  await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
  await waitFor(() => guy.locator('.syncdot--synced').count(), 20000, 'guy synced');
  await shot(guy, '03-today-guy');

  await check('Settings on his own: one page, "Your person?" on the card', async () => {
    await guy.goto(`${url}/settings`);
    await guy.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
    await guy.getByRole('button', { name: 'Your person?' }).waitFor({ timeout: 5000 });
    await guy.waitForTimeout(600);
    await guy.screenshot({ path: resolve(shots, '03s-settings-solo-full.png'), fullPage: true });
    if (await guy.getByRole('heading', { name: /Bottom bar|Today page/ }).count()) throw new Error('Settings still edits the bar or Today');
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
  });

  // ---------- Invite Hila
  await guy.getByText('Bring your person in').click();
  const codeEl = guy.locator('.codepanel__code');
  await codeEl.waitFor({ timeout: 15000 });
  const code = (await codeEl.textContent()).trim();
  log('invite code', code);
  await shot(guy, '04-invite');
  await guy.keyboard.press('Escape');

  await hila.goto(url);
  await hila.getByRole('button', { name: /i have a code/i }).click();
  await hila.getByLabel('Invite code').fill(code);
  await hila.getByRole('button', { name: /^join$/i }).click();
  await hila.getByText(/Guy invited you/).waitFor({ timeout: 15000 });
  await hila.getByLabel('Your name').fill('Hila');
  await hila.getByRole('radio', { name: 'pink' }).click();
  await hila.getByRole('button', { name: /^join/i }).click();
  await hila.getByRole('heading', { name: /Hila!/, level: 1 }).waitFor();

  await check('Hila receives the shared projects', async () => {
    await hila.goto(`${url}/lists`);
    for (const name of ['Shopping', 'Chores', 'To do']) {
      await waitFor(async () => (await hila.locator('.foldercard__name', { hasText: name }).count()) > 0, 20000, `${name} on hila`);
    }
    await shot(hila, '05-lists-hila');
    // The shopping lists are projects inside Shopping, a project like any other.
    await hila.locator('.foldercard__name', { hasText: /^Shopping$/ }).click();
    for (const name of [/^Groceries$/, /^Home shopping$/]) await hila.locator('.foldercard__name', { hasText: name }).waitFor({ timeout: 10000 });
  });

  // ---------- Shopping sync, both ways
  await check('Guy adds groceries; Hila sees them live', async () => {
    await guy.goto(`${url}/shop`);
    await addVia(guy, ['milk', 'עגבניות', 'light bulbs']);
    await hila.goto(`${url}/shop`);
    await waitFor(async () => (await hila.locator('.row__title', { hasText: 'milk' }).count()) > 0, 15000, 'milk on hila');
    await waitFor(async () => (await hila.locator('.row__title', { hasText: 'עגבניות' }).count()) > 0, 15000, 'tomatoes on hila');
    await shot(guy, '06-shop-guy');
  });

  await check('Smart routing: light bulbs go to Home shopping', async () => {
    await hila.locator('.foldercard__name', { hasText: /^Home shopping$/ }).click();
    await waitFor(async () => (await hila.locator('.row__title', { hasText: 'light bulbs' }).count()) > 0, 10000, 'bulbs in home');
    if (await hila.locator('.row__title', { hasText: 'milk' }).count()) throw new Error('milk went to Home shopping');
    await hila.goto(`${url}/shop`);
  });

  await check('No duplicates: adding milk again says it exists', async () => {
    await plus(hila);
    await hila.locator('.composer__input').fill('Milk');
    await hila.locator('.composer__input').press('Enter');
    await hila.getByText(/is already in/).waitFor({ timeout: 5000 });
    await hila.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    const n = await hila.locator('.row__title', { hasText: /^milk/i }).count();
    if (n !== 1) throw new Error(`expected 1 milk row, found ${n}`);
  });

  await check('Hila ticks milk off; Guy sees it done', async () => {
    await hila.locator('li.row', { has: hila.locator('.row__title', { hasText: /^milk/i }) }).first().getByRole('checkbox').click();
    await shot(hila, '07-shop-hila');
    await guy.goto(`${url}/shop`);
    try {
      await waitFor(async () => (await guy.locator('li.row:not(.is-done)', { hasText: /^milk/ }).count()) === 0, 15000, 'milk done on guy');
    } finally {
      await shot(guy, '07b-shop-guy');
    }
  });

  await check('Hila swipes the tomatoes right: they go into Ongoing; ticked there, Guy sees them done', async () => {
    const tomato = (p) => p.locator('li.row', { has: p.locator('.row__title', { hasText: 'עגבניות' }) }).first();
    // Nothing swiped in yet: milk was ticked off plainly, so no card.
    if (await hila.locator('.ongoing').count()) throw new Error('an Ongoing card before anything went in');
    // Being on it tells her person: a push goes out, and his Today says where she is.
    // (Its own push: not the one that tells him what she just ticked off.)
    const pushed = hila.waitForRequest((r) => /\/api\/h\/[^/]+\/notify$/.test(r.url()) && r.postDataJSON()?.topic === 'onit', { timeout: 8000 });
    await swipeRow(hila, hilaCtx, tomato(hila), 150);
    await hila.locator('.ongoing li.row', { hasText: 'עגבניות' }).waitFor({ timeout: 3000 });
    await pushed;
    await hila.getByText(/On it now/).first().waitFor({ timeout: 3000 });
    await guy.goto(url);
    await guy.locator('.notice', { hasText: /Hila is on Shopping now/ }).waitFor({ timeout: 10000 });
    await shot(guy, '07d-today-partner-on-it');
    // In the card, not also in the list under it.
    const n = await hila.locator('.row__title', { hasText: 'עגבניות' }).count();
    if (n !== 1) throw new Error(`expected the tomatoes once, found ${n}`);
    await shot(hila, '07c-shop-ongoing');
    await hila.locator('.ongoing li.row', { hasText: 'עגבניות' }).getByRole('checkbox').click();
    await hila.locator('.ongoing .donechip', { hasText: 'עגבניות' }).waitFor({ timeout: 3000 });
    await guy.goto(`${url}/shop`);
    await waitFor(async () => (await guy.locator('li.row:not(.is-done)', { hasText: 'עגבניות' }).count()) === 0, 15000, 'tomatoes done on guy');
    // Nothing of hers is open in Ongoing any more: she's no longer "on it".
    await guy.goto(url);
    await waitFor(async () => (await guy.locator('.notice', { hasText: /Hila is on/ }).count()) === 0, 10000, 'the on-it notice to go');
    // Clear files it away; the card goes.
    await hila.locator('.ongoing').getByRole('button', { name: 'Clear', exact: true }).click();
    await hila.locator('.ongoing').waitFor({ state: 'detached', timeout: 3000 });
  });

  // ---------- Privacy
  await check('An "Only me" item never reaches the partner', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await addVia(guy, ['Ring for Hila 💍', 'Book dinner friday']);
    await into(guy, guy.locator('li.row', { hasText: 'Ring for Hila' }));
    await guy.locator('.echip', { hasText: 'Ours' }).click();
    await guy.getByRole('radio', { name: /^private/i }).click();
    await shot(guy, '08-private-item');
    await guy.goBack();
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await waitFor(async () => (await hila.locator('.row__title', { hasText: 'Book dinner' }).count()) > 0, 15000, 'dinner on hila');
    await new Promise((r) => setTimeout(r, 1500));
    const leaked = await hila.locator('.row__title', { hasText: 'Ring for Hila' }).count();
    if (leaked) throw new Error('private item is visible to Hila!');
    const stored = await hila.evaluate(
      () =>
        new Promise((resolve) => {
          const r = indexedDB.open('gila-hub');
          r.onsuccess = () => {
            const tx = r.result.transaction('entities', 'readonly');
            const all = tx.objectStore('entities').getAll();
            all.onsuccess = () => resolve(JSON.stringify(all.result));
          };
        }),
    );
    if (stored.includes('Ring for Hila')) throw new Error('private title found in Hila’s local database');
    await shot(hila, '09-todo-hila');
  });

  // ---------- Requests
  await check('Requests: Hila asks Guy with no date; it waits on Guy’s Today, tagged "Hila asked"', async () => {
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await addVia(hila, ['Fix the kettle @guy']);
    await hila.locator('li.row', { hasText: 'Fix the kettle' }).getByText('Asked Guy').waitFor({ timeout: 5000 });
    await guy.goto(`${url}/`);
    // It isn't for right now: it waits in Us, a colour card, and Hila's tag on the day card says so.
    const fold = guy.locator('.wcard[data-card="asks"]', { hasText: 'Hila asked you for' });
    try {
      await fold.waitFor({ timeout: 10000 });
    } catch {
      log('ask NOT live on guy; reloading');
      await guy.reload();
      await fold.waitFor({ timeout: 10000 });
    }
    await guy.locator('.daycard__tag', { hasText: 'Hila asked 1' }).waitFor({ timeout: 5000 });
    if (await guy.locator('li.row', { hasText: 'Fix the kettle' }).count()) throw new Error('the ask is open before it was asked for');
    await shot(guy, '09a-waiting-on-you');
    // The tag opens its card, in place.
    await guy.locator('.daycard__tag').click();
    const row = guy.locator('.wcard[data-card="asks"].is-open li.row', { hasText: 'Fix the kettle' });
    await row.waitFor({ timeout: 5000 });
    await row.getByText('Hila asked').waitFor({ timeout: 5000 });
    await shot(guy, '09a1-asks-open');
  });

  await check('Requests: Guy asks Hila; it shows under "You asked Hila…" on his Today', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await plus(guy);
    await guy.locator('.composer__input').fill('Water the balcony plants @hila today');
    await guy.locator('.sheet .echip', { hasText: 'Ask Hila' }).click();
    await guy.getByRole('switch', { name: 'Needs my OK when done' }).click();
    await guy.locator('.composer__input').press('Enter');
    await guy.goto(`${url}/`);
    // Us: a colour card says it; a tap picks it up and opens the rows.
    const card = guy.locator('.wcard', { hasText: 'you asked Hila for' });
    await card.waitFor({ timeout: 5000 });
    await card.locator('.wcard__face').click();
    await guy.locator('.wcard.is-open').waitFor({ timeout: 3000 });
    await guy.locator('li.row', { hasText: 'Water the balcony plants' }).getByText('Asked Hila · needs OK').waitFor({ timeout: 5000 });
    await shot(guy, '09a2-you-asked');
  });

  await check('Requests: Hila does it, Guy OKs it', async () => {
    await hila.goto(`${url}/`);
    const row = hila.locator('li.row', { hasText: 'Water the balcony plants' });
    await openAsks(hila);
    try {
      await row.waitFor({ timeout: 8000 });
      log('request row appeared live');
    } catch {
      log('request row NOT live; reloading');
      await hila.reload();
      await openAsks(hila);
      await row.waitFor({ timeout: 8000 });
      log('request row appeared after reload');
    }
    await row.getByText('Guy asked').waitFor({ timeout: 5000 });
    await shot(hila, '09a3-today-hila');
    await row.getByRole('checkbox').click();
    await hila.getByText(/Sent to Guy for an OK/).waitFor({ timeout: 5000 });
    await guy.goto(`${url}/`);
    const waiting = guy.locator('#today li.row', { hasText: 'Water the balcony plants' });
    await waiting.getByText('Hila did it · OK?').waitFor({ timeout: 15000 });
    await shot(guy, '09b-waiting-ok');
    await waiting.getByRole('button', { name: 'OK', exact: true }).click();
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await waitFor(async () => (await hila.locator('li.row:not(.is-done)', { hasText: 'Water the balcony plants' }).count()) === 0, 15000, 'confirmed on hila');
  });

  // ---------- Chores
  await check('Chores: a plain project; a repeating chore rolls forward when ticked', async () => {
    // An old /chores link lands on Projects; Chores is a folder like any other.
    await guy.goto(`${url}/chores`);
    await guy.getByRole('heading', { name: 'Folders', level: 1 }).waitFor();
    await guy.locator('.foldercard', { hasText: /^Chores/ }).first().click();
    await guy.getByRole('heading', { name: 'Chores', exact: true, level: 1 }).waitFor();
    await addVia(guy, ['Water the plants every week']);
    await shot(guy, '10-chores');
    const row = guy.locator('li.row', { hasText: 'Water the plants' });
    await row.getByRole('checkbox').click();
    await guy.getByText(/fresh again/).waitFor({ timeout: 5000 });
  });

  await check('Projects: create a new one; the phone’s Back closes the sheet', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard--new').first().click();
    // The phone's Back closes the sheet, and you're still on Projects.
    await guy.goBack();
    await guy.locator('.sheet').waitFor({ state: 'detached', timeout: 3000 });
    if (new URL(guy.url()).pathname !== '/lists') throw new Error(`Back left Projects: ${guy.url()}`);
    await guy.locator('.foldercard--new').first().click();
    await guy.locator('.sheet .ccard__input').fill('Next trip');
    await guy.getByRole('button', { name: /create folder/i }).click();
    await guy.getByRole('heading', { name: 'Next trip', level: 1 }).waitFor({ timeout: 5000 });
    await shot(guy, '12-project');
  });


  await check('New: the "+" asks Hila from the composer, with an OK', async () => {
    await guy.goto(`${url}/`);
    await plus(guy);
    await guy.getByRole('textbox', { name: 'What needs doing?' }).fill('Return the library books @hila');
    await guy.locator('.sheet .echip', { hasText: 'Ask Hila' }).click();
    await guy.getByRole('switch', { name: 'Needs my OK when done' }).click();
    await shot(guy, '13-composer-ask');
    // It goes to the last project added to (the composer's project chip says which): go there.
    const where = (await guy.locator('.sheet .echip').first().innerText()).trim();
    await guy.getByRole('button', { name: 'Add', exact: true }).click();
    // Add puts it there and closes.
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: new RegExp(`^${where}$`) }).click();
    await guy.locator('li.row', { hasText: 'Return the library books' }).getByText('Asked Hila · needs OK').waitFor({ timeout: 5000 });
  });

  await check('New from Today: no date, starts in my private To-Do (no Who there); asking Hila takes it to a shared folder', async () => {
    await guy.goto(`${url}/`);
    await plus(guy);
    await guy.locator('.composer__input').fill('Water the herbs');
    const dest = () => guy.locator('.sheet .echip').first().innerText().then((t) => t.trim());
    if ((await dest()) !== 'To-Do') throw new Error(`new from Today starts in ${await dest()}`);
    if (await guy.locator('.sheet .echip', { hasText: /^Today/ }).count()) throw new Error('new from Today has a date by itself');
    // A private task is mine alone: no Who on it.
    if (await guy.locator('.sheet .echip', { hasText: /Ask|Who/ }).count()) throw new Error('a private task offers Who');
    // Asking in the words takes it to a shared folder.
    await guy.locator('.composer__input').fill('Water the herbs @hila');
    await waitFor(async () => (await dest()) !== 'To-Do', 3000, 'the ask leaves the private To-Do');
    await shot(guy, '13b-today-ask-chip');
    await guy.getByRole('button', { name: 'Add', exact: true }).click();
    await hila.goto(`${url}/`);
    await hila.locator('.wcard[data-card="asks"]', { hasText: 'Water the herbs' }).waitFor({ timeout: 15000 });
  });

  // ---------- Today, arranged
  await check('Today: Guy hides Highlights, Our question and The week, and moves Us up; it sticks after a reload', async () => {
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    await guy.waitForTimeout(1000);
    await shot(guy, '14-today-paired');
    await guy.screenshot({ path: resolve(shots, '14b-today-paired-full.png'), fullPage: true });
    await guy.getByRole('button', { name: 'Edit Today' }).click();
    await guy.getByRole('heading', { name: 'Edit Today', level: 1 }).waitFor();
    await guy.waitForTimeout(500);
    await shot(guy, '15-edit-today');
    const rows = () => guy.locator('.homecards .homecard:not(.is-lifted) .homecard__title').allInnerTexts();
    const before = await rows();
    if (before.join() !== 'Today,Our question,Highlights,Us,The week') throw new Error(`unexpected slots: ${before.join(', ')}`);
    await guy.getByRole('button', { name: 'Hide Highlights' }).click();
    await waitFor(async () => !(await rows()).includes('Highlights'), 3000, 'Highlights hidden');
    await guy.getByRole('button', { name: 'Hide The week' }).click();
    await waitFor(async () => !(await rows()).includes('The week'), 3000, 'The week hidden');
    await guy.locator('.homeghost', { hasText: 'The week' }).waitFor({ timeout: 3000 });
    await guy.getByRole('button', { name: 'Hide Our question' }).click();
    await waitFor(async () => !(await rows()).includes('Our question'), 3000, 'Our question hidden');
    // Keyboard reorder from the grip: pick up, up, drop.
    await guy.getByRole('button', { name: 'Move Us' }).focus();
    for (const key of ['Space', 'ArrowUp', 'Space']) {
      await guy.keyboard.press(key);
      await guy.waitForTimeout(250);
    }
    await waitFor(async () => (await rows()).join() === 'Us,Today', 3000, 'Us moved up');
    await shot(guy, '15b-edit-today-after');
    await guy.getByRole('button', { name: 'Done', exact: true }).click();
    await guy.reload();
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    await guy.waitForTimeout(1000);
    const titles = await guy.locator('.home h2.section__title').allInnerTexts();
    if (titles.some((t) => t.startsWith('The week') || t.startsWith('Our question'))) throw new Error('a hidden block is back after a reload');
    const us = titles.findIndex((t) => t.startsWith('Us'));
    const today = titles.findIndex((t) => t.startsWith('Today'));
    if (us < 0 || today < 0 || us > today) throw new Error(`order after reload: ${titles.join(' | ')}`);
    await shot(guy, '16-today-arranged');
  });

  await check('Today: the "Hila asked" tag on the card finds her ask; "Back to the default" restores the page', async () => {
    await guy.locator('.daycard__tag').click();
    await waitFor(async () => {
      return guy.locator('.wcard[data-card="asks"] li.is-ask').first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      });
    }, 3000, 'scrolled to the ask');
    await shot(guy, '17-ask-found');
    await guy.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await guy.getByRole('button', { name: 'Edit Today' }).click();
    await guy.getByRole('button', { name: 'Back to the default' }).click();
    await guy.getByText('Today is back to the default').waitFor({ timeout: 3000 });
    const slots = await guy.locator('.homecards .homecard:not(.is-lifted) .homecard__title').allInnerTexts();
    if (slots.join() !== 'Today,Our question,Highlights,Us,The week') throw new Error(`after reset: ${slots.join(', ')}`);
    await guy.getByRole('button', { name: 'Done', exact: true }).click();
    // (The mode takes its step back out of the history: let it, before the next check loads a page.)
    await guy.locator('.home--editing').waitFor({ state: 'detached', timeout: 3000 });
    await guy.waitForTimeout(300);
  });

  // ---------- Settings
  await check('Settings: color, and Check for updates is honest', async () => {
    await guy.goto(`${url}/settings`);
    await guy.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
    await guy.waitForTimeout(600);
    await guy.screenshot({ path: resolve(shots, '18-settings-paired-full.png'), fullPage: true });
    await guy.locator('.mecard').evaluate((e) => scrollBy(0, e.getBoundingClientRect().top - 100));
    await guy.getByRole('button', { name: 'Color', exact: true }).click();
    await guy.getByRole('radio', { name: 'pink, Hila’s' }).waitFor({ timeout: 3000 });
    await shot(guy, '21-settings-color-paired');
    await guy.getByRole('button', { name: 'Color', exact: true }).click();
    await guy.evaluate(() => (window.__stay = 'here'));
    const pill = guy.getByRole('button', { name: 'Check for updates' });
    await pill.scrollIntoViewIfNeeded();
    await pill.click();
    await guy.getByRole('button', { name: 'You’re up to date' }).waitFor({ timeout: 12000 });
    await shot(guy, '22-settings-up-to-date');
    if ((await guy.evaluate(() => window.__stay)) !== 'here') throw new Error('the page reloaded');
  });

  await check('Projects: Guy drags To do onto his bar; Hila’s bar stays hers', async () => {
    const keys = (p) => p.locator('nav.tabbar [data-key]').evaluateAll((els) => els.map((e) => e.dataset.key).filter((k) => k !== '__gap'));
    await hila.goto(`${url}/`);
    await hila.getByRole('heading', { name: /Hila!/, level: 1 }).waitFor();
    const hilaBefore = (await keys(hila)).join();
    await guy.goto(`${url}/lists`);
    await guy.getByRole('heading', { name: 'Folders', level: 1 }).waitFor();
    const cdp = await guyCtx.newCDPSession(guy);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const folder = guy.locator('.folderslot', { has: guy.locator('.foldercard__name', { hasText: /^To do$/ }) });
    await folder.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await guy.waitForTimeout(300);
    const f = await folder.boundingBox();
    const from = { x: f.x + f.width / 2, y: f.y + f.height / 2 };
    await touch('touchStart', from.x, from.y);
    await guy.waitForTimeout(450);
    if (!(await guy.locator('nav.tabbar.is-receiving').count())) throw new Error('the bar did not rise to meet the folder');
    const shop = await guy.locator('nav.tabbar [data-key^="l:"]').first().boundingBox();
    const to = { x: shop.x + shop.width - 3, y: shop.y + shop.height / 2 };
    for (let i = 1; i <= 30; i++) {
      await touch('touchMove', from.x + ((to.x - from.x) * i) / 30, from.y + ((to.y - from.y) * i) / 30);
      await guy.waitForTimeout(16);
    }
    await guy.waitForTimeout(350);
    if (!(await guy.locator('.dragwrap .tabchip').count())) throw new Error('over the bar the folder should be a tab');
    await shot(guy, '20b-projects-folder-over-bar');
    await touch('touchEnd', to.x, to.y);
    await guy.getByText('To do is pinned to the bar').waitFor({ timeout: 3000 });
    const mine = await keys(guy);
    // Today, his private To-Do (pinned first, made for him), Shopping, the dropped To do, Folders.
    if (mine.length !== 5 || !mine[1].startsWith('l:todo') || !mine[2].startsWith('l:') || !mine[3].startsWith('l:')) throw new Error(`Guy's bar after the drop: ${mine}`);
    await hila.waitForTimeout(1500);
    await hila.reload();
    await hila.getByRole('heading', { name: /Hila!/, level: 1 }).waitFor();
    const hilaAfter = (await keys(hila)).join();
    if (hilaAfter !== hilaBefore) throw new Error(`Hila's bar changed: ${hilaBefore} → ${hilaAfter}`);
  });

  await check('The bar: its ✎ arranges it; a task rested on Shopping is pinned inside it, a hold and a slide away', async () => {
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    await guy.getByRole('button', { name: 'Arrange the bar' }).click();
    await guy.locator('nav.tabbar.tabbar--edit').waitFor({ timeout: 3000 });
    if (!guy.url().endsWith('/lists')) throw new Error(`the ✎ should open Folders, not ${guy.url()}`);
    await shot(guy, '20c-bar-arranging');
    await guy.getByRole('button', { name: 'Done arranging the bar' }).click();
    await guy.locator('nav.tabbar.tabbar--edit').waitFor({ state: 'detached', timeout: 3000 });
    // Pin the first thing in Shopping: held, carried onto Shopping's tab and rested there.
    const shopTab = guy.locator('nav.tabbar [data-key^="l:"]', { hasText: 'Shopping' });
    await shopTab.click();
    const row = guy.locator('li.row[data-id]').first();
    await row.waitFor();
    const title = (await row.locator('.row__title').first().textContent()).trim();
    const rowId = await row.getAttribute('data-id');
    const cdp = await guyCtx.newCDPSession(guy);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    {
      const rr = await row.locator('.row__title').first().boundingBox();
      const tb = await shopTab.boundingBox();
      const from = { x: rr.x + 60, y: rr.y + rr.height / 2 };
      const to = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
      await touch('touchStart', from.x, from.y);
      await guy.waitForTimeout(450);
      for (let i = 1; i <= 20; i++) {
        await touch('touchMove', from.x + ((to.x - from.x) * i) / 20, from.y + ((to.y - from.y) * i) / 20);
        await guy.waitForTimeout(16);
      }
      await guy.locator('.pinnote', { hasText: 'Let go to pin in Shopping' }).waitFor({ timeout: 3000 });
      await shot(guy, '20c2-bar-rest-to-pin');
      await touch('touchEnd', to.x, to.y);
    }
    await guy.getByText('Pinned in Shopping').first().waitFor({ timeout: 3000 });
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    const t = await shopTab.boundingBox();
    const at = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
    // Held and let go in place: the fan stays open.
    await touch('touchStart', at.x, at.y);
    await guy.waitForTimeout(500);
    await touch('touchEnd', at.x, at.y);
    await guy.locator('.tabfan.is-open').waitFor({ timeout: 3000 });
    await shot(guy, '20d-bar-fan-open');
    if (!(await guy.getByRole('button', { name: `Take ${title} out of Shopping` }).count())) throw new Error('the open fan should have an × for each pin');
    await guy.keyboard.press('Escape');
    await guy.locator('.tabfan').waitFor({ state: 'detached', timeout: 3000 });
    // Held, then up onto it: let go there and it opens.
    await touch('touchStart', at.x, at.y);
    await guy.waitForTimeout(500);
    const r = await guy.locator('.tabfan [data-thing]').filter({ hasText: title }).first().boundingBox();
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', at.x, at.y + (r.y + r.height / 2 - at.y) * (i / 12));
      await guy.waitForTimeout(20);
    }
    await guy.locator('.tabfan__row.is-lit').waitFor({ timeout: 2000 });
    await touch('touchEnd', at.x, r.y + r.height / 2);
    await cdp.detach();
    await guy.waitForURL(`${url}/i/${rowId}`, { timeout: 3000 });
    // A folder too: on Folders, carried onto Shopping's tab and held still there, it goes inside.
    await guy.goto(`${url}/lists`);
    await guy.getByRole('heading', { name: 'Folders', level: 1 }).waitFor();
    const chores = guy.locator('.folderslot', { has: guy.locator('.foldercard__name', { hasText: /^Chores$/ }) });
    await chores.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await guy.waitForTimeout(300);
    const cb = await chores.boundingBox();
    const tb = await shopTab.boundingBox();
    const from = { x: cb.x + cb.width / 2, y: cb.y + cb.height / 2 };
    const to = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
    const fcdp = await guyCtx.newCDPSession(guy);
    const ftouch = (type, x, y) => fcdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await ftouch('touchStart', from.x, from.y);
    await guy.waitForTimeout(450);
    for (let i = 1; i <= 30; i++) {
      await ftouch('touchMove', from.x + ((to.x - from.x) * i) / 30, from.y + ((to.y - from.y) * i) / 30);
      await guy.waitForTimeout(16);
    }
    await guy.waitForTimeout(1100);
    // The gap closed: Shopping's tab is back where it rests; the hand goes onto it.
    const back = await shopTab.boundingBox();
    await ftouch('touchMove', back.x + back.width / 2, back.y + back.height / 2);
    await guy.locator('.pinnote', { hasText: 'Let go to pin in Shopping' }).waitFor({ timeout: 3000 });
    await ftouch('touchEnd', back.x + back.width / 2, back.y + back.height / 2);
    await fcdp.detach();
    await guy.getByText('Pinned in Shopping').first().waitFor({ timeout: 3000 });
    if (await guy.locator('nav.tabbar [data-key^="l:"]', { hasText: 'Chores' }).count()) throw new Error('held still, Chores should go inside Shopping, not be a tab of its own');
  });

  await check('Settings: Hila sees Guy on her card and can turn request alerts off', async () => {
    await hila.goto(`${url}/settings`);
    await hila.getByRole('heading', { name: 'Settings', level: 1 }).waitFor();
    // Guy's cursor on her card is alive: tap it and it waves.
    await hila.locator('.mecard__tag .pcursor').click();
    await hila.locator('.mecard__tag .pcursor.is-wave').waitFor({ timeout: 4000 });
    await shot(hila, '23a-settings-guy-waves');
    await hila.locator('.mecard__tag', { hasText: 'Guy' }).waitFor({ timeout: 5000 });
    await hila.getByText('You and Guy · together since').waitFor({ timeout: 5000 });
    const alerts = hila.getByRole('switch', { name: 'Request alerts' });
    if ((await alerts.getAttribute('aria-checked')) !== 'true') throw new Error('request alerts should start on');
    // What Guy adds and ticks off reaches her too, unless she says not to.
    if ((await hila.getByRole('switch', { name: 'Added and done alerts' }).getAttribute('aria-checked')) !== 'true') throw new Error('added-and-done alerts should start on');
    await hila.waitForTimeout(400);
    await hila.screenshot({ path: resolve(shots, '23-settings-hila-full.png'), fullPage: true });
    await alerts.click();
    await waitFor(async () => (await alerts.getAttribute('aria-checked')) === 'false', 3000, 'alerts off');
    await alerts.click();
  });

  // ---------- Ideas
  const IDEA = 'Pin a project to the top of Today';
  const IDEA2 = 'Pin a project to the top of Today, with its count';
  await check('Ideas: Guy writes one; Hila sees it with his dot and a new-dot on her tag', async () => {
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    await guy.locator('.ideatag').click();
    await guy.getByRole('dialog', { name: 'Ideas for Gila Hub' }).waitFor();
    const box = guy.getByRole('textbox', { name: 'New idea' });
    await box.fill(IDEA);
    await box.press('Enter');
    await guy.getByRole('button', { name: IDEA, exact: true }).waitFor({ timeout: 3000 });
    await shot(guy, '24-ideas-guy');
    await guy.keyboard.press('Escape');
    await guy.getByRole('dialog').waitFor({ state: 'detached', timeout: 3000 });

    await hila.goto(`${url}/`);
    await hila.getByRole('heading', { name: /Hila!/, level: 1 }).waitFor();
    await hila.locator('.ideatag .ideatag__dot').waitFor({ timeout: 15000 });
    const label = await hila.locator('.ideatag').getAttribute('aria-label');
    if (label !== 'Ideas for Gila Hub, 1 open, new from Guy') throw new Error(`tag says: ${label}`);
    await shot(hila, '25-ideas-hila-tag');
    await hila.locator('.ideatag').click();
    const row = hila.locator('li.idea', { hasText: IDEA });
    await row.waitFor({ timeout: 3000 });
    const dot = await row.locator('.idea__dot').evaluate((e) => getComputedStyle(e).backgroundColor);
    if (dot !== 'rgb(36, 209, 254)') throw new Error(`Guy's dot should be sky, got ${dot}`);
    await row.getByText('Guy · ').waitFor({ timeout: 3000 });
  });

  await check('Ideas: Hila edits and resolves it; Guy sees it under Resolved by Hila', async () => {
    await hila.getByRole('button', { name: IDEA, exact: true }).click();
    const edit = hila.getByRole('textbox', { name: 'Edit idea' });
    await edit.fill(IDEA2);
    await edit.press('Enter');
    const row = hila.locator('li.idea', { hasText: IDEA2 });
    await row.getByText('edited by Hila').waitFor({ timeout: 3000 });
    await shot(hila, '26-ideas-hila-edited');
    await row.getByRole('checkbox', { name: IDEA2 }).click();
    await hila.locator('.sheet li.idea:not(.is-done)').waitFor({ state: 'detached', timeout: 3000 });
    await hila.locator('.sheet').getByRole('heading', { name: /Resolved/ }).waitFor({ timeout: 3000 });
    await hila.keyboard.press('Escape');

    await guy.locator('.ideatag .ideatag__dot').waitFor({ timeout: 15000 });
    await guy.locator('.ideatag').click();
    const sheet = guy.locator('.sheet');
    await sheet.getByRole('heading', { name: /Resolved/ }).waitFor({ timeout: 5000 });
    if (await sheet.locator('li.idea:not(.is-done)').count()) throw new Error('the idea is still open for Guy');
    await sheet.getByRole('button', { name: 'Show' }).click();
    const done = sheet.locator('li.idea.is-done', { hasText: IDEA2 });
    await done.getByText('Resolved by Hila').waitFor({ timeout: 3000 });
    await shot(guy, '27-ideas-guy-resolved');
    await guy.keyboard.press('Escape');
    await guy.getByRole('dialog').waitFor({ state: 'detached', timeout: 3000 });
    if (await guy.locator('.ideatag__dot').count()) throw new Error('the new-dot stayed after Guy looked');
  });

  await check('Notes: Guy sticks one on Shopping; Hila finds it from Today, reads it and peels it off', async () => {
    const NOTE = 'Don’t forget the milk 💛';
    await guy.goto(`${url}/shop`);
    await plus(guy, 'note');
    await guy.getByRole('dialog', { name: 'A note for Hila' }).waitFor();
    // Long words at the biggest size never run off the paper.
    const clipped = () =>
      guy.evaluate(() => [...document.querySelectorAll('.sheet .nf__text')].filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1).length);
    await guy.getByRole('textbox', { name: 'Your note' }).fill('Don’t forget the milk, the eggs, the good bread from the corner place, and call your mum back tonight ✨ jumpy gql');
    await guy.getByRole('button', { name: 'Text size' }).click();
    await guy.getByRole('slider', { name: 'Text size' }).fill('30');
    await guy.waitForTimeout(250);
    await shot(guy, '27b-note-long');
    if (await clipped()) throw new Error('the words run off the note');
    await guy.getByRole('button', { name: 'Text size' }).click();
    await guy.getByRole('textbox', { name: 'Your note' }).fill(NOTE);
    await guy.getByRole('button', { name: 'Paper' }).click();
    await guy.getByRole('radio', { name: 'pink' }).click();
    // The words a size by hand.
    await guy.getByRole('button', { name: 'Text size' }).click();
    await guy.getByRole('slider', { name: 'Text size' }).fill('13');
    // A photo on it, drawn on.
    await guy.locator('.sheet input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/photo.png', import.meta.url)));
    await guy.locator('.sheet .nf__photo img').waitFor({ timeout: 5000 });
    // Its tray opens by itself: cut it into a heart.
    const ph = guy.locator('.sheet .nf__photo');
    await guy.getByRole('radio', { name: 'Heart' }).click();
    await guy.locator('.sheet .nf__photo--heart').waitFor({ timeout: 3000 });
    // A tap on the photo closes its tray (and opens it again): the shape stays a heart.
    await ph.click();
    await guy.locator('.noteedit__tray').waitFor({ state: 'detached', timeout: 3000 });
    await ph.click();
    await guy.getByRole('radio', { name: 'Heart' }).waitFor({ timeout: 3000 });
    if (!(await guy.locator('.sheet .nf__photo--heart').count())) throw new Error('tapping the photo changed its shape');
    // Hold it and drag it down and left: it moves on the note.
    const pb = await ph.boundingBox();
    await guy.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
    await guy.mouse.down();
    await guy.waitForTimeout(520);
    await guy.mouse.move(pb.x + pb.width / 2 - 120, pb.y + pb.height / 2 + 160, { steps: 8 });
    await guy.mouse.up();
    await guy.mouse.click(5, 300);
    const pb2 = await ph.boundingBox();
    if (!(pb2.y > pb.y + 100 && pb2.x < pb.x - 60)) throw new Error(`the photo didn't move: ${JSON.stringify(pb)} → ${JSON.stringify(pb2)}`);
    await shot(guy, '28-note-write');
    // The pencil: draw right on the note.
    await guy.getByRole('button', { name: 'Draw on the note' }).click();
    const pad = await guy.locator('.sheet .nf__draw').boundingBox();
    await guy.mouse.move(pad.x + pad.width * 0.15, pad.y + pad.height * 0.85);
    await guy.mouse.down();
    for (let i = 1; i <= 8; i++) await guy.mouse.move(pad.x + pad.width * (0.15 + i * 0.07), pad.y + pad.height * (0.85 - Math.sin(i / 2.5) * 0.1));
    await guy.mouse.up();
    await guy.locator('.sheet .nf__ink path').waitFor({ timeout: 3000 });
    // A second line in another colour, then the eraser wipes it away.
    await guy.getByRole('radio', { name: 'sky' }).click();
    await guy.mouse.move(pad.x + pad.width * 0.2, pad.y + pad.height * 0.3);
    await guy.mouse.down();
    for (let i = 1; i <= 6; i++) await guy.mouse.move(pad.x + pad.width * (0.2 + i * 0.08), pad.y + pad.height * 0.3 + (i % 2) * 12);
    await guy.mouse.up();
    await shot(guy, '28a-note-pen');
    const paths = () => guy.locator('.sheet .sticky .nf__ink').first().locator('path').count();
    if ((await paths()) !== 2) throw new Error(`expected two lines, found ${await paths()} paths`);
    await guy.getByRole('button', { name: 'Eraser' }).click();
    // (Reaching the eraser can scroll the sheet: measure the note again.)
    const pad2 = await guy.locator('.sheet .nf__draw').boundingBox();
    await guy.mouse.move(pad2.x + pad2.width * 0.35, pad2.y + pad2.height * 0.22);
    await guy.mouse.down();
    await guy.mouse.move(pad2.x + pad2.width * 0.35, pad2.y + pad2.height * 0.4, { steps: 6 });
    await guy.mouse.up();
    if ((await paths()) !== 1) throw new Error(`the eraser should have left just the first line, found ${await paths()} paths`);
    await guy.getByRole('button', { name: 'Done drawing' }).click();
    await shot(guy, '28b-note-drawn');
    await guy.getByRole('button', { name: 'Stick it' }).click();
    await guy.locator('.stuck').waitFor({ timeout: 3000 });
    await shot(guy, '29-note-guy-shop');

    await hila.goto(`${url}/`);
    const notice = hila.locator('.notice--note');
    await notice.waitFor({ timeout: 15000 });
    if (!/Guy left you a note on Shopping/.test(await notice.innerText())) throw new Error(`Today says: ${await notice.innerText()}`);
    await shot(hila, '30-note-hila-today');
    await notice.click();
    const stuck = hila.locator('.stuck');
    await stuck.waitFor({ timeout: 3000 });
    await stuck.locator('.nf__photo img').waitFor({ timeout: 15000 });
    await stuck.locator('.nf__photo--heart').waitFor({ timeout: 3000 });
    await stuck.locator('.nf__ink path').waitFor({ timeout: 3000 });
    await hila.waitForTimeout(700);
    await shot(hila, '31-note-hila-shop');
    // A tap reads it.
    await stuck.locator('.sticky__text').click();
    await hila.getByRole('dialog', { name: 'A note' }).getByText(NOTE).waitFor({ timeout: 3000 });
    // …and it stays open (the tap's own click mustn't land on the sheet's veil).
    await hila.waitForTimeout(600);
    if (!(await hila.getByRole('dialog', { name: 'A note' }).count())) throw new Error('the note closed right after opening');
    await shot(hila, '32-note-hila-read');
    await hila.keyboard.press('Escape');
    await hila.getByRole('dialog').waitFor({ state: 'detached', timeout: 3000 });
    // Hold it, then drag it down and left; Guy sees it there too.
    const box = await stuck.boundingBox();
    await hila.mouse.move(box.x + 40, box.y + 30);
    await hila.mouse.down();
    await hila.waitForTimeout(550);
    await hila.mouse.move(box.x - 120, box.y + 260, { steps: 10 });
    await hila.mouse.up();
    // Still lifted (mouse): press anywhere else and drag round and in; it turns and shrinks.
    const lifted0 = await stuck.evaluate((n) => [parseFloat(n.style.getPropertyValue('--scale') || '1'), parseFloat(n.style.getPropertyValue('--rot'))]);
    const c = await stuck.boundingBox();
    const cx = c.x + c.width / 2;
    const cy = c.y + c.height / 2;
    await hila.mouse.move(cx + 160, cy);
    await hila.mouse.down();
    for (let i = 1; i <= 10; i++) {
      const ang = (i / 10) * 0.7;
      const d = 160 - i * 7;
      await hila.mouse.move(cx + d * Math.cos(ang), cy + d * Math.sin(ang));
    }
    await hila.mouse.up();
    const twisted = await stuck.evaluate((n) => [parseFloat(n.style.getPropertyValue('--scale')), parseFloat(n.style.getPropertyValue('--rot'))]);
    if (!(twisted[0] < lifted0[0] * 0.7) || Math.abs(twisted[1] - lifted0[1]) < 25) throw new Error(`dragging elsewhere didn't turn/size it: ${lifted0} → ${twisted}`);
    // A plain click elsewhere puts it down.
    await hila.mouse.click(5, 400);
    await hila.locator('.stuck.is-lifted').waitFor({ state: 'detached', timeout: 3000 });
    await shot(hila, '32b-note-moved');
    const top = await stuck.evaluate((n) => parseFloat(n.style.top));
    if (top < 250) throw new Error(`the note didn't move: top is ${top}`);
    await guy.waitForFunction(() => {
      const n = document.querySelector('.stuck');
      return n && parseFloat(n.style.top) > 250;
    }, null, { timeout: 15000 });
    // A finger holds it and moves it; a second finger, anywhere, turns and sizes it; let go, it's down.
    const before = await stuck.evaluate((n) => [parseFloat(n.style.getPropertyValue('--scale') || '1'), parseFloat(n.style.getPropertyValue('--rot')), n.getBoundingClientRect().top]);
    await stuck.evaluate(async (n) => {
      const r = n.getBoundingClientRect();
      const ax = r.left + r.width / 2;
      const ay = r.top + r.height / 2;
      const wait = (ms) => new Promise((r2) => setTimeout(r2, ms));
      n.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 21, clientX: ax, clientY: ay, bubbles: true, pointerType: 'touch', isPrimary: true }));
      await wait(500);
      const t = (id, x, y, target = n) => new Touch({ identifier: id, target, clientX: x, clientY: y });
      const fire = (type, touches, target = n) => target.dispatchEvent(new TouchEvent(type, { touches, changedTouches: touches, bubbles: true, cancelable: true }));
      // The holding finger moves down a bit…
      fire('touchmove', [t(1, ax, ay + 40)]);
      await wait(16);
      // …a second finger lands somewhere else on the screen, then twists and spreads.
      const far = document.querySelector('.band') ?? document.body;
      fire('touchstart', [t(1, ax, ay + 40), t(2, ax + 60, ay + 40, far)], far);
      for (let i = 1; i <= 10; i++) {
        const a = (i / 10) * 0.6;
        const d = 60 + i * 6;
        fire('touchmove', [t(1, ax, ay + 40), t(2, ax + d * Math.cos(a), ay + 40 + d * Math.sin(a), far)], far);
        await wait(16);
      }
      fire('touchend', [t(1, ax, ay + 40)], far);
      fire('touchend', []);
    });
    await hila.waitForTimeout(300);
    const note = await stuck.evaluate((n) => [parseFloat(n.style.getPropertyValue('--scale')), parseFloat(n.style.getPropertyValue('--rot')), n.getBoundingClientRect().top]);
    if (!(note[0] > before[0] * 1.5) || Math.abs(note[1] - before[1]) < 20) throw new Error(`a second finger didn't size/turn it: ${before} → ${note}`);
    if (await hila.locator('.stuck.is-lifted').count()) throw new Error('the note stayed up after letting go');
    // Guy sees it as Hila left it.
    await guy.waitForFunction((s) => {
      const n = document.querySelector('.stuck');
      return n && parseFloat(n.style.getPropertyValue('--scale')) > s;
    }, before[0] * 1.5, { timeout: 15000 });
    await hila.mouse.click(5, 400);
    await shot(hila, '32b2-note-pinched');
    // The tick: read, collected. It flies into Projects, which catches it.
    await stuck.locator('.sticky__check').click();
    await hila.waitForTimeout(330);
    await shot(hila, '32b3-note-flying');
    await hila.locator('nav.tabbar [data-key="projects"].is-catch').waitFor({ timeout: 3000 });
    await stuck.waitFor({ state: 'detached', timeout: 3000 });
    await guy.locator('.stuck').waitFor({ state: 'detached', timeout: 15000 });
    await hila.goto(`${url}/lists`);
    await hila.locator('.pinboard .sticky', { hasText: NOTE }).waitFor({ timeout: 5000 });
    await hila.locator('.collected').scrollIntoViewIfNeeded();
    await shot(hila, '32c-notes-collected');
    // Brought back from the collection: it's on Shopping again (and the page goes there).
    await hila.locator('.pinboard__note', { hasText: NOTE }).click();
    await hila.getByRole('button', { name: /Put it back on Shopping/ }).click();
    await hila.locator('.stuck', { hasText: NOTE }).waitFor({ timeout: 5000 });
    await shot(hila, '32d-note-back');
    // And kept again.
    await hila.locator('.stuck .sticky__check').click();
    await hila.locator('.stuck').waitFor({ state: 'detached', timeout: 5000 });

    // With the app open, the next one rings in from the top.
    await hila.goto(`${url}/`);
    await hila.waitForTimeout(800);
    await guy.goto(`${url}/lists`);
    await plus(guy, 'note');
    await guy.getByRole('textbox', { name: 'Your note' }).fill('Your turn for the bins 🗑️');
    await guy.getByRole('button', { name: 'Stick it' }).click();
    const card = hila.locator('.arrival');
    await card.waitFor({ timeout: 15000 });
    // It arrives as a small sticky, saying who it's from and what it says.
    if (!/From Guy[\s\S]*Your turn for the bins/.test(await card.innerText())) throw new Error(`the card says: ${await card.innerText()}`);
    await hila.waitForTimeout(700);
    await shot(hila, '33-arrival');
    await card.locator('.arrival__sticky').click();
    await hila.locator('.stuck').waitFor({ timeout: 3000 });
  });

  await check('What arrives is the thing itself: Hila’s ask lands on Guy as her card, and "I’m on it" is one tap on it', async () => {
    await guy.goto(`${url}/`);
    await guy.locator('.arrival').waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await plus(hila);
    await hila.getByRole('textbox', { name: 'What needs doing?' }).fill('Descale the kettle @guy');
    await hila.locator('.sheet .echip', { hasText: 'Ask Guy' }).waitFor({ timeout: 3000 });
    await hila.getByRole('button', { name: 'Add', exact: true }).click();
    const card = guy.locator('.arrival--task');
    await card.waitFor({ timeout: 15000 });
    if (!/Hila asks[\s\S]*Descale the kettle/.test(await card.innerText())) throw new Error(`the card says: ${await card.innerText()}`);
    // Her card: her colour, the task's own tick, and the one thing to answer with.
    await card.getByRole('checkbox', { name: /Descale the kettle/ }).waitFor({ timeout: 2000 });
    await guy.waitForTimeout(600);
    await shot(guy, '34-arrival-ask');
    await card.getByRole('button', { name: /I’m on it/ }).click();
    await guy.getByText('Hila will see you’re on it').waitFor({ timeout: 3000 });
    await card.waitFor({ state: 'detached', timeout: 3000 });
    // She does: the row says whose it is.
    await hila.locator('li.row', { hasText: 'Descale the kettle' }).getByText('Guy’s on it').waitFor({ timeout: 10000 });
  });

  await check('What we each did: Hila adds a task and ticks it off, a sealed push goes to Guy for each; arriving while he looks, it is her card saying so', async () => {
    await guy.goto(`${url}/`);
    await guy.locator('.arrival').waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    // It goes once she's been still a moment (so an Undo unsays it, and a few go as one).
    const actPush = () => hila.waitForRequest((r) => /\/api\/h\/[^/]+\/notify$/.test(r.url()) && String(r.postDataJSON()?.topic).startsWith('act-'), { timeout: 15000 });
    let pushed = actPush();
    await addVia(hila, ['Book the vet']);
    const row = hila.locator('li.row', { has: hila.locator('.row__title', { hasText: 'Book the vet' }) }).first();
    const id = await row.getAttribute('data-id');
    let body = (await pushed).postDataJSON();
    // To Guy alone, about that task, and nothing the relay can read.
    if (body.members.length !== 1 || body.topic !== `act-${id}`) throw new Error(`pushed to ${body.members} as ${body.topic}`);
    if (/vet/i.test(body.payload) || JSON.parse(body.payload).k !== 'h') throw new Error('the push is not sealed');
    // As his phone's worker hands it to the open app: her card, the task's own tick.
    const from = body.members[0] === (await memberOf(guy)) ? await memberOf(hila) : null;
    if (!from) throw new Error('the push was not for Guy');
    const arrive = (note) => guy.evaluate((n) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'push', note: n, notes: [n] } })), note);
    await arrive({ kind: 'added', title: 'Hila added to To do', body: 'Book the vet', url: `/i/${id}`, from });
    const card = guy.locator('.arrival--task');
    await card.waitFor({ timeout: 5000 });
    await waitFor(async () => /Hila added[\s\S]*Book the vet/.test(await card.innerText()), 10000, 'her card to say what she added');
    await card.getByRole('checkbox', { name: /Book the vet/ }).waitFor({ timeout: 2000 });
    await guy.waitForTimeout(600);
    await shot(guy, '34b-arrival-added');
    await card.waitFor({ state: 'detached', timeout: 9000 });
    // Ticked off: he hears that too.
    pushed = actPush();
    await row.getByRole('checkbox').click();
    body = (await pushed).postDataJSON();
    if (body.topic !== `act-${id}`) throw new Error(`pushed as ${body.topic}`);
    await arrive({ kind: 'did', title: 'Hila did it', body: 'Book the vet', url: `/i/${id}`, from });
    await waitFor(async () => /Hila did it[\s\S]*Book the vet/.test(await card.innerText()), 10000, 'her card to say she did it');
    await waitFor(async () => (await card.getByRole('checkbox', { name: /Book the vet/ }).getAttribute('aria-checked')) === 'true', 10000, 'the card to show it ticked');
    await guy.waitForTimeout(600);
    await shot(guy, '34c-arrival-did');
  });

  await check('Our question: Guy answers on Today; Hila hears it, sees only that he did, answers, and then both read both', async () => {
    const answerPush = (p) => p.waitForRequest((r) => /\/api\/h\/[^/]+\/notify$/.test(r.url()) && String(r.postDataJSON()?.topic).startsWith('a-'), { timeout: 20000 });
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor();
    const gq = guy.locator('.qcard').first();
    await gq.waitFor({ timeout: 5000 });
    // Each reads it about the other, by name.
    const asked = await gq.locator('.qcard__q').innerText();
    if (!/Hila/.test(asked)) throw new Error(`Guy's question is not about Hila: ${asked}`);
    await gq.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(guy, '35-question');
    const pushed = answerPush(guy);
    await gq.getByLabel('Your answer').fill('Her laugh at her own jokes');
    await gq.getByLabel('Your answer').press('Enter');
    await guy.getByText('Sent to Hila').waitFor({ timeout: 3000 });
    await gq.locator('.qsaid--mine', { hasText: 'Her laugh at her own jokes' }).waitFor({ timeout: 3000 });
    // Once Undo has had its moment: to Hila alone, sealed.
    const body = (await pushed).postDataJSON();
    if (body.members.length !== 1 || body.members[0] !== (await memberOf(hila))) throw new Error(`answer pushed to ${body.members}`);
    if (/laugh/i.test(body.payload) || JSON.parse(body.payload).k !== 'h') throw new Error('the answer push is not sealed');

    await hila.goto(`${url}/`);
    await hila.getByRole('heading', { name: /Hila!/, level: 1 }).waitFor();
    const hq = hila.locator('.qcard').first();
    if (!/Guy/.test(await hq.locator('.qcard__q').innerText())) throw new Error('Hila’s question is not about Guy');
    await hq.getByText('Answer to reveal Guy’s answer').waitFor({ timeout: 15000 });
    if (await hila.getByText('Her laugh at her own jokes').count()) throw new Error('Hila sees Guy’s answer before answering');
    // Answered: no other question this week.
    if (await hq.getByRole('button', { name: 'Another question' }).count()) throw new Error('the question can still be swapped once answered');
    await hq.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(hila, '35b-question-waiting');
    const told = answerPush(hila);
    await hq.getByLabel('Your answer').fill('The way he hums when cooking');
    await hq.getByRole('button', { name: 'Send' }).click();
    await hq.locator('.qsaid', { hasText: 'Her laugh at her own jokes' }).waitFor({ timeout: 3000 });
    await hq.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await shot(hila, '35c-question-both');
    if ((await told).postDataJSON().members[0] !== (await memberOf(guy))) throw new Error('Hila’s answer was not pushed to Guy');
    await gq.locator('.qsaid', { hasText: 'The way he hums when cooking' }).waitFor({ timeout: 15000 });
    // Mine changes with a tap.
    await gq.locator('.qsaid--mine').click();
    await gq.getByLabel('Your answer').fill('Her laugh, always');
    await gq.getByLabel('Your answer').press('Enter');
    await guy.getByText('Answer changed').waitFor({ timeout: 3000 });
    await hq.locator('.qsaid', { hasText: 'Her laugh, always' }).waitFor({ timeout: 15000 });
    // On a computer it sits beside the doing, with the week and Us.
    await guy.setViewportSize({ width: 1280, height: 900 });
    await guy.waitForTimeout(600);
    await shot(guy, '35d-question-wide');
    await guy.setViewportSize({ width: 390, height: 844 });
    await guy.waitForTimeout(300);
  });

  await check('Notes stay out of the way while Today is being edited', async () => {
    await guy.goto(`${url}/`);
    await plus(guy, 'note');
    await guy.getByRole('textbox', { name: 'Your note' }).fill('Dinner at 8? 🍝');
    await guy.getByRole('button', { name: 'Stick it' }).click();
    await hila.goto(`${url}/`);
    const note = hila.locator('.stuck', { hasText: 'Dinner at 8' });
    await note.waitFor({ timeout: 15000 });
    await hila.getByRole('button', { name: 'Edit Today' }).click();
    await hila.getByRole('heading', { name: 'Edit Today', level: 1 }).waitFor();
    if (await note.isVisible()) throw new Error('the note shows while editing Today');
    await waitFor(async () => (await hila.locator('.fab').evaluate((e) => getComputedStyle(e).opacity)) === '0', 2000, 'the + steps aside while editing Today');
    await hila.keyboard.press('Escape');
    await hila.getByRole('heading', { name: 'Edit Today', level: 1 }).waitFor({ state: 'detached', timeout: 3000 });
    await note.waitFor({ state: 'visible', timeout: 3000 });
    await note.locator('.sticky__check').click();
    await note.waitFor({ state: 'detached', timeout: 3000 });
  });

  await check('Today: the Ours ↔ Mine tag narrows the page, and remembers it', async () => {
    await hila.goto(`${url}/`);
    const today = hila.locator('.homeus');
    await today.getByText('Return the library books').waitFor({ timeout: 5000 });
    // Mine only: Guy's ask is ours, so it steps aside.
    await hila.locator('.scopetag').click();
    await today.getByText('Return the library books').waitFor({ state: 'detached', timeout: 3000 });
    await shot(hila, '34-today-mine');
    await hila.reload();
    await hila.locator('.scopetag.is-mine').waitFor({ timeout: 5000 });
    await hila.locator('.scopetag').click();
    await hila.locator('.homeus').getByText('Return the library books').waitFor({ timeout: 10000 });
  });

  await check('The path: a task deep inside nested projects shows every step, and each step goes there', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^Next trip$/ }).click();
    await guy.getByRole('heading', { name: 'Next trip', level: 1 }).waitFor({ timeout: 5000 });
    // The + makes a project inside this one.
    await guy.locator('.fab').first().click();
    await guy.getByRole('menuitem', { name: 'Folder inside Next trip' }).click();
    await guy.locator('.sheet .ccard__input').fill('Packing');
    await guy.getByRole('button', { name: /create folder/i }).click();
    await guy.getByRole('heading', { name: 'Packing', level: 1 }).waitFor({ timeout: 5000 });
    const path = () => guy.locator('.crumbs--path .crumbs__go').allInnerTexts().then((t) => t.join(' ').replace(/\s+/g, ' ').trim());
    if ((await path()) !== 'Folders Next trip') throw new Error(`Packing's path: ${await path()}`);
    await addVia(guy, ['Passport']);
    // A new task can go under one: pick Passport in the composer's tree, and it's a subtask.
    await plus(guy);
    await guy.locator('.composer__input').fill('Visa photos');
    await guy.locator('.sheet .echip', { hasText: 'Packing' }).click();
    await guy.locator('.place__pick', { hasText: 'Passport' }).click();
    await guy.locator('.sheet .echip', { hasText: 'Passport' }).waitFor({ timeout: 3000 });
    await shot(guy, '12a-subtask-pick');
    await guy.locator('.composer__input').press('Enter');
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await into(guy, guy.locator('li.row', { hasText: 'Passport' }));
    await guy.locator('li.row', { hasText: 'Visa photos' }).waitFor({ timeout: 3000 });
    await addVia(guy, ['Check the expiry']);
    // (A subtask's name is written in where it is: its › is what goes in.)
    await into(guy, guy.locator('li.row', { hasText: 'Check the expiry' }));
    await guy.waitForTimeout(300);
    if ((await path()) !== 'Folders Next trip Packing Passport') throw new Error(`the task's path: ${await path()}`);
    await shot(guy, '12b-path');
    await guy.locator('.crumbs__go', { hasText: 'Next trip' }).click();
    await guy.getByRole('heading', { name: 'Next trip', level: 1 }).waitFor({ timeout: 3000 });
  });

  await check('Ongoing in a folder inside: it stays in that folder’s list, marked, not in the outer folder’s card; on its own page it is in the card', async () => {
    // Still on Next trip, with Packing inside it.
    const inner = guy.locator('.aisle[data-list]', { has: guy.locator('.aisle__head', { hasText: 'Packing' }) });
    const passport = inner.locator('li.row:not(.row--nested)', { hasText: 'Passport' }).first();
    await swipeRow(guy, guyCtx, passport.locator(':scope > .row__body .row__title'), 150);
    await passport.locator(':scope > .row__body .meta--ongoing').waitFor({ timeout: 3000 });
    if (await guy.locator('.ongoing li.row', { hasText: 'Passport' }).count()) throw new Error('the inner folder’s task went into the outer folder’s Ongoing card');
    await shot(guy, '12c-ongoing-inside');
    await guy.locator('.foldercard__name', { hasText: /^Packing$/ }).click();
    await guy.getByRole('heading', { name: 'Packing', level: 1 }).waitFor({ timeout: 5000 });
    await guy.locator('.ongoing li.row', { hasText: 'Passport' }).waitFor({ timeout: 3000 });
    await shot(guy, '12d-ongoing-its-page');
    await guy.goBack();
    await guy.getByRole('heading', { name: 'Next trip', level: 1 }).waitFor({ timeout: 5000 });
    // Swiped left where it is, it's out.
    await swipeRow(guy, guyCtx, passport.locator(':scope > .row__body .row__title'), -150);
    await passport.locator(':scope > .row__body .meta--ongoing').waitFor({ state: 'detached', timeout: 3000 });
    await waitFor(async () => (await guy.locator('.toast').count()) === 0, 8000, 'the toasts to go');
  });

  await check('The … menus: a task moves and lives in a second place from its menu; a folder’s settings open from its own', async () => {
    // Still on Next trip. Into Packing, then its task.
    await guy.locator('.foldercard__name', { hasText: /^Packing$/ }).click();
    await guy.getByRole('heading', { name: 'Packing', level: 1 }).waitFor({ timeout: 5000 });
    await into(guy, guy.locator('li.row', { hasText: 'Passport' }));
    await guy.locator('.hero--item').waitFor({ timeout: 5000 });
    const path = () => guy.locator('.crumbs--path .crumbs__go').allInnerTexts().then((t) => t.join(' ').replace(/\s+/g, ' ').trim());
    // The path is only a path: nothing in it but its steps.
    if (await guy.locator('.crumbs--path button:not(.crumbs__go)').count()) throw new Error('the path still carries actions');
    const more = () => guy.getByRole('button', { name: 'More', exact: true }).and(guy.locator('.iconbtn')).click();
    await more();
    await guy.locator('.sheet').getByRole('button', { name: /^Move to/ }).click();
    await guy.getByRole('heading', { name: 'Where it lives' }).waitFor({ timeout: 3000 });
    await guy.locator('.sheet .place__pick', { hasText: /^Next trip/ }).first().click();
    await guy.locator('.moveask').getByRole('button', { name: 'Move', exact: true }).click();
    await guy.getByText(/Moved to Next trip/).waitFor({ timeout: 4000 });
    if ((await path()) !== 'Folders Next trip') throw new Error(`after the move, its path: ${await path()}`);
    // Its subtasks came along.
    await guy.locator('li.row', { hasText: 'Visa photos' }).waitFor({ timeout: 3000 });
    await guy.locator('.toast').first().waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    // Also in a second folder: then (and only then) the path says so.
    await more();
    await guy.locator('.sheet').getByRole('button', { name: /^Also in/ }).click();
    await guy.locator('.sheet .place__pick', { hasText: /^To do/ }).first().click();
    await guy.locator('.crumbs__also', { hasText: 'Also in To do' }).waitFor({ timeout: 4000 });
    await shot(guy, '12c-also-in');
    // And in a third place: the path counts them. Taken out of one, it names the other again.
    await more();
    await guy.locator('.sheet').getByRole('button', { name: /^Also in To do/ }).click();
    await guy.getByRole('heading', { name: 'Where it lives' }).waitFor({ timeout: 3000 });
    await guy.locator('.sheet .place__pick', { hasText: /^Chores/ }).first().click();
    await guy.locator('.crumbs__also', { hasText: 'Also in 2 places' }).waitFor({ timeout: 4000 });
    await guy.locator('.crumbs__also').click();
    await guy.getByRole('button', { name: 'Take it out of Chores' }).click();
    await guy.keyboard.press('Escape');
    await guy.locator('.crumbs__also', { hasText: 'Also in To do' }).waitFor({ timeout: 4000 });
    // The folder's own settings, from its menu.
    await guy.locator('.crumbs__go', { hasText: 'Next trip' }).click();
    await guy.getByRole('heading', { name: 'Next trip', level: 1 }).waitFor({ timeout: 3000 });
    // A right click on a task's row: its menu, right there (no going in).
    await guy.locator('li.row', { hasText: 'Passport' }).first().click({ button: 'right' });
    await guy.locator('.sheet').getByRole('button', { name: /^Delete/ }).waitFor({ timeout: 3000 });
    if (!/\/l\//.test(new URL(guy.url()).pathname)) throw new Error('a right click on a row left the folder');
    await guy.keyboard.press('Escape');
    await guy.locator('.sheet').first().waitFor({ state: 'detached', timeout: 4000 });
    // On a phone, the same menu from the three dots at the row's end.
    await guy.locator('li.row', { hasText: 'Passport' }).first().locator(':scope > .row__more').click();
    await guy.locator('.sheet').getByRole('button', { name: /^Delete/ }).waitFor({ timeout: 3000 });
    await guy.keyboard.press('Escape');
    await guy.locator('.sheet').first().waitFor({ state: 'detached', timeout: 4000 });
    if (await guy.locator('main .echip', { hasText: /Task template|Show tasks from/ }).count()) throw new Error('the folder still shows its settings as chips');
    await guy.getByRole('button', { name: 'Folder settings' }).click();
    await shot(guy, '12d-folder-menu');
    await guy.locator('.sheet').getByRole('button', { name: /^Task template/ }).click();
    await guy.getByRole('heading', { name: 'New tasks in Next trip' }).waitFor({ timeout: 3000 });
    await guy.keyboard.press('Escape');
    await guy.locator('.sheet').first().waitFor({ state: 'detached', timeout: 4000 });
    await guy.getByRole('button', { name: 'Folder settings' }).click();
    await guy.locator('.sheet').getByRole('button', { name: /^Show tasks from/ }).click();
    await guy.locator('.sheet .place__pick').first().waitFor({ timeout: 3000 });
    await guy.keyboard.press('Escape');
    await guy.locator('.sheet').first().waitFor({ state: 'detached', timeout: 4000 });
  });

  // ---------- Recovery
  await check('The +: pressing it opens the choices at once; slide to one and let go makes it; let go elsewhere, or back on the +, and nothing is made; a tap still opens it', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.fab').waitFor({ timeout: 5000 });
    const cdp = await guyCtx.newCDPSession(guy);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const mid = async (sel) => {
      const r = await guy.locator(sel).first().boundingBox();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const slide = async (from, to) => {
      for (let i = 1; i <= 8; i++) {
        await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8, id: 1 }]);
        await guy.waitForTimeout(20);
      }
    };
    const fab = await mid('.fab');
    // Finger down: the choices are there before it lifts (no hold to wait out).
    await touch('touchStart', [{ ...fab, id: 1 }]);
    await guy.locator('.addmenu').waitFor({ timeout: 300 });
    // Up to the task: it lights; letting go there opens the composer.
    const task = await mid('.addmenu__item--task .addmenu__face');
    await slide(fab, task);
    await guy.locator('.addmenu__item--task.is-aimed').waitFor({ timeout: 1000 });
    await shot(guy, '30-plus-slide');
    await touch('touchEnd', []);
    await guy.locator('.composer__input').waitFor({ timeout: 3000 });
    if (await guy.locator('.addmenu').count()) throw new Error('the choices stayed after one was made');
    await guy.keyboard.press('Escape');
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await guy.waitForTimeout(400);
    // Up and back down onto the +: never mind.
    await touch('touchStart', [{ ...fab, id: 1 }]);
    await guy.locator('.addmenu').waitFor({ timeout: 300 });
    await slide(fab, task);
    await slide(task, fab);
    await touch('touchEnd', []);
    await guy.locator('.addmenu').waitFor({ state: 'detached', timeout: 2000 });
    if (await guy.locator('.sheet').count()) throw new Error('letting go on the + made something');
    await guy.waitForTimeout(400);
    // Away from everything: never mind.
    await touch('touchStart', [{ ...fab, id: 1 }]);
    await guy.locator('.addmenu').waitFor({ timeout: 300 });
    const away = { x: 60, y: fab.y - 260 };
    await slide(fab, away);
    await touch('touchEnd', []);
    await guy.locator('.addmenu').waitFor({ state: 'detached', timeout: 2000 });
    if (await guy.locator('.sheet').count()) throw new Error('letting go far away made something');
    await cdp.detach();
    await guy.waitForTimeout(400);
    // A plain tap opens it and leaves it open; another closes it.
    await guy.locator('.fab').click();
    await guy.waitForTimeout(500);
    if (!(await guy.locator('.addmenu').count())) throw new Error('a tap did not leave the choices open');
    await guy.locator('.fab').click();
    await guy.locator('.addmenu').waitFor({ state: 'detached', timeout: 2000 });
  });

  await check('Dismissing takes away only what is on top: in New with the calendar open, a tap outside, Esc and Back each close the calendar and leave New; Esc closes one sheet of two, and asks before closing New with words in it, as its × and a pull down do; Back closes the + menu, search and an edit mode, not the page', async () => {
    // Somewhere for a stray Back to go, so "Back left the page" would show.
    await guy.goto(`${url}/lists`);
    await guy.locator('nav.tabbar [data-key="today"]').click();
    await guy.getByRole('heading', { level: 1 }).first().waitFor();
    const here = async (what) => {
      await guy.waitForTimeout(400);
      if (new URL(guy.url()).pathname !== '/') throw new Error(`${what} left the page: ${guy.url()}`);
    };
    await plus(guy);
    await guy.locator('.composer__input').fill('Layer check');
    for (const [how, act] of [
      ['a tap outside', () => guy.touchscreen.tap(195, 6)],
      ['Esc', () => guy.keyboard.press('Escape')],
      ['Back', () => guy.goBack()],
    ]) {
      await guy.locator('.sheet .echip', { hasText: 'Date' }).click();
      await guy.locator('.sheet .whencard').waitFor({ timeout: 3000 });
      await act();
      await guy.locator('.sheet .whencard').waitFor({ state: 'detached', timeout: 3000 });
      await guy.waitForTimeout(400);
      if ((await guy.locator('.sheet:not(.is-closing) .composer').count()) !== 1) throw new Error(`${how} closed New along with the calendar`);
    }
    if ((await guy.locator('.composer__input').inputValue()) !== 'Layer check') throw new Error('the words were lost');
    // With the calendar open, Add is still one tap away.
    await guy.locator('.sheet .echip', { hasText: 'Date' }).click();
    await guy.locator('.sheet .whencard').waitFor({ timeout: 3000 });
    const add = await guy.locator('.composer__add').boundingBox();
    if (!add || add.y + add.height > 844) throw new Error('Add is out of reach with the calendar open');
    await guy.keyboard.press('Escape');
    // A sheet over a sheet: Esc closes the one on top.
    await guy.locator('.sheet .echip', { hasText: 'Tags' }).click();
    await guy.locator('.tagpick__manage').click();
    await guy.locator('.sheet:not(.is-closing)').nth(1).waitFor({ timeout: 3000 });
    await guy.keyboard.press('Escape');
    await guy.waitForTimeout(500);
    if ((await guy.locator('.sheet:not(.is-closing)').count()) !== 1 || !(await guy.locator('.composer').count())) throw new Error('Esc closed more than the sheet on top');
    await guy.keyboard.press('Escape');
    await guy.locator('.sheet .panel').waitFor({ state: 'detached', timeout: 3000 });
    // Nothing open in it, words written: Esc asks first. Esc on the question goes back to writing.
    const ask = guy.getByRole('heading', { name: 'Save this task?' });
    await guy.keyboard.press('Escape');
    await ask.waitFor({ timeout: 3000 });
    await guy.keyboard.press('Escape');
    await ask.waitFor({ state: 'detached', timeout: 3000 });
    await guy.waitForTimeout(400);
    if ((await guy.locator('.sheet:not(.is-closing) .composer').count()) !== 1 || (await guy.locator('.composer__input').inputValue()) !== 'Layer check') throw new Error('Esc on the question did not go back to writing');
    // By hand it's the same: its × asks, and a pull on the question goes back to writing.
    await guy.locator('.sheet .sheet__close').first().click();
    await ask.waitFor({ timeout: 3000 });
    await guy.waitForTimeout(400);
    await pullSheet(guy, guyCtx, 200);
    await ask.waitFor({ state: 'detached', timeout: 3000 });
    if ((await guy.locator('.sheet:not(.is-closing) .composer').count()) !== 1 || (await guy.locator('.composer__input').inputValue()) !== 'Layer check') throw new Error('a pull on the question did not go back to writing');
    // A pull down on New: a short one is shrugged off, a real pull asks (and the sheet stays).
    await pullSheet(guy, guyCtx, 50);
    if ((await ask.count()) || (await guy.locator('.sheet:not(.is-closing) .composer').count()) !== 1) throw new Error('a short pull on New with words in it did something');
    await pullSheet(guy, guyCtx, 240);
    await ask.waitFor({ timeout: 3000 });
    if ((await guy.locator('.composer__input').inputValue()) !== 'Layer check') throw new Error('pulling New down lost the words');
    await guy.getByRole('button', { name: 'Discard' }).click();
    await guy.waitForFunction(() => !document.querySelector('.sheet'), null, { timeout: 3000 });
    await here('discarding New');
    // The + menu, search and Edit Today: Back closes each, and the page stays.
    await guy.locator('.fab').first().click();
    await guy.locator('.addmenu').waitFor({ timeout: 3000 });
    await guy.goBack();
    await guy.locator('.addmenu').waitFor({ state: 'detached', timeout: 3000 });
    await here('Back on the + menu');
    await guy.locator('[aria-label="Search"]:visible').first().click();
    await guy.locator('.searchlayer').waitFor({ timeout: 3000 });
    await guy.goBack();
    await guy.locator('.searchlayer').waitFor({ state: 'detached', timeout: 3000 });
    await here('Back on search');
    await guy.getByRole('button', { name: 'Edit Today' }).first().click();
    await guy.locator('.home--editing').waitFor({ timeout: 3000 });
    await guy.goBack();
    await guy.locator('.home--editing').waitFor({ state: 'detached', timeout: 3000 });
    await here('Back on Edit Today');
    if (await guy.getByText('Layer check').count()) throw new Error('discarding New added the task');
  });

  await check('Search forgives typos: what is a slip away comes as a close match, after what matches as written, and it can still be created; Enter takes the first thing offered', async () => {
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { level: 1 }).first().waitFor();
    await addVia(guy, ['Water the ficus']);
    await guy.locator('[aria-label="Search"]:visible').first().click();
    const field = guy.locator('.searchlayer input');
    const near = guy.locator('.searchlayer__near ~ .rows .row__title', { hasText: 'Water the ficus' });
    await field.fill('ficus');
    await guy.locator('.searchlayer .row__title', { hasText: 'Water the ficus' }).waitFor({ timeout: 3000 });
    if (await guy.locator('.searchlayer__near').count()) throw new Error('found as written, yet it shows as a close match');
    // A letter missing, two swapped, the words the other way round.
    for (const typo of ['fcus', 'fiucs watre', 'ficus water']) {
      await field.fill(typo);
      await near.waitFor({ timeout: 3000 }).catch(() => {
        throw new Error(`"${typo}" did not find it`);
      });
    }
    await shot(guy, '45b-search-typo');
    if (!(await guy.locator('.searchlayer__make .token').count())) throw new Error('with only close matches, it can no longer be created');
    await field.fill('qqzzy');
    await guy.getByText('Nothing matches “qqzzy”').waitFor({ timeout: 3000 });
    // Enter takes the first thing offered. Nothing found: that's making a task of the words.
    await field.press('Enter');
    await guy.locator('.searchlayer').waitFor({ state: 'detached', timeout: 3000 });
    await guy.locator('.composer__input').waitFor({ timeout: 3000 });
    if ((await guy.locator('.composer__input').inputValue()) !== 'qqzzy') throw new Error('Enter on nothing found did not start a task with the words');
    await guy.locator('.composer__input').fill('');
    await guy.keyboard.press('Escape');
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    // Something found: the first result, lit from the start.
    await guy.locator('[aria-label="Search"]:visible').first().click();
    await field.fill('ficus');
    await guy.locator('.searchlayer .row.is-lit .row__title', { hasText: 'Water the ficus' }).waitFor({ timeout: 3000 });
    await field.press('Enter');
    await guy.locator('.searchlayer').waitFor({ state: 'detached', timeout: 3000 });
    await guy.locator('.hero--item').waitFor({ timeout: 5000 });
    if ((await guy.locator('.hero__titleinput').inputValue()) !== 'Water the ficus') throw new Error('Enter did not go to the first result');
  });

  await check('A kept-stocked thing in Ongoing: at its buy-at count it swipes in; counted back up it is a done chip with its count, which opens right there; Clear sends it to In stock', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^Chores$/ }).click();
    await guy.getByRole('heading', { name: 'Chores', level: 1 }).waitFor();
    await addVia(guy, ['Dish soap']);
    // Count it (2 to start, buy at 1): stocked up it isn't a task, so no Ongoing; at 1 it is.
    await into(guy, guy.locator('li.row', { hasText: 'Dish soap' }));
    await guy.locator('.echip--expand').click();
    await guy.locator('.echip', { hasText: 'Stock' }).click();
    await guy.getByRole('button', { name: 'Have: one less' }).waitFor({ timeout: 3000 });
    if (await guy.locator('.echip', { hasText: 'Ongoing' }).count()) throw new Error('stocked up, it still offers Ongoing');
    await guy.getByRole('button', { name: 'Have: one less' }).click();
    await guy.locator('.echip', { hasText: 'Ongoing' }).waitFor({ timeout: 3000 });
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^Chores$/ }).click();
    const row = guy.locator('li.row', { hasText: 'Dish soap' });
    await row.first().waitFor({ timeout: 5000 });
    await swipeRow(guy, guyCtx, row.first(), 180);
    const inCard = guy.locator('.ongoing li.row', { hasText: 'Dish soap' });
    await inCard.waitFor({ timeout: 3000 });
    // Bought two: counted in the card, it becomes a chip there, not a row under In stock.
    await inCard.locator('button.stockcount').click();
    for (let i = 0; i < 2; i++) await guy.getByRole('button', { name: 'Dish soap: one more' }).click();
    await guy.locator('.ongoing__head').click();
    const chip = guy.locator('.ongoing .stockchip', { hasText: 'Dish soap' });
    await chip.waitFor({ timeout: 3000 });
    if ((await guy.locator('.ongoing__of').textContent()).trim() !== '1/1') throw new Error('the bought one does not count as done in Ongoing');
    if (await guy.getByRole('button', { name: /In stock/ }).count()) throw new Error('bought in Ongoing, it is under In stock too');
    await shot(guy, '45c-ongoing-stock');
    // The chip's count opens in place; back down to 1 it is a row to do again.
    await chip.click();
    for (let i = 0; i < 2; i++) await guy.getByRole('button', { name: 'Dish soap: one less' }).click();
    await guy.locator('.ongoing__head').click();
    await inCard.waitFor({ timeout: 3000 });
    await inCard.locator('button.stockcount').click();
    for (let i = 0; i < 2; i++) await guy.getByRole('button', { name: 'Dish soap: one more' }).click();
    await guy.locator('.ongoing__head').click();
    await chip.waitFor({ timeout: 3000 });
    // Clear: out of Ongoing and under In stock, still counted (never filed with Done).
    await guy.locator('.ongoing').getByRole('button', { name: 'Clear', exact: true }).click();
    await guy.locator('.ongoing').waitFor({ state: 'detached', timeout: 3000 });
    await guy.getByRole('button', { name: /In stock/ }).click();
    await guy.locator('li.row', { hasText: 'Dish soap' }).locator('.stockcount', { hasText: '3' }).waitFor({ timeout: 3000 });
  });

  await check('Add with nothing written: the card says so and takes the cursor; written, it adds', async () => {
    await guy.goto(`${url}/`);
    await guy.getByRole('heading', { level: 1 }).first().waitFor();
    await plus(guy);
    await guy.locator('.composer__input').waitFor({ timeout: 5000 });
    // (It looks off, and the test tool won't click what says it's off; a finger does.)
    await guy.waitForTimeout(500);
    const off = await guy.locator('.composer__add').boundingBox();
    await guy.touchscreen.tap(off.x + off.width / 2, off.y + off.height / 2);
    await guy.locator('.composer__card.is-nudged').waitFor({ timeout: 2000 });
    await shot(guy, '37-not-yet');
    const says = await guy.locator('.composer .ccard__sub').innerText();
    if (!/Write what it is first/.test(says)) throw new Error(`the card said: ${says}`);
    if (!(await guy.locator('.composer__input').evaluate((e) => e === document.activeElement))) throw new Error('the cursor is not on the card');
    await guy.locator('.composer__input').fill('Now it has a name');
    if (await guy.locator('.composer__card.is-nudged').count()) throw new Error('the hint stayed after writing');
    // Everything a task can have is here from the start: a note, and behind the arrow a star.
    await guy.getByPlaceholder('Add a note').fill('And a note from the start');
    await guy.locator('.composer .echip--expand').click();
    await guy.locator('.composer .echip', { hasText: /^Highlight/ }).click();
    await guy.locator('.composer__add').click();
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await into(guy, guy.locator('li.row', { hasText: 'Now it has a name' }).first());
    await guy.locator('textarea.notes').waitFor({ timeout: 5000 });
    if ((await guy.locator('textarea.notes').inputValue()) !== 'And a note from the start') throw new Error('the note written in New is not on the task');
    if (!(await guy.getByRole('button', { name: 'In your Highlights' }).count())) throw new Error('the star set in New is not on the task');
  });

  await check('Dragging: up and down only places a task, a pause on a row included; pulled right it goes under the one above; pulled left it comes out; a card moves sideways, and rested on another goes under it', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard--new').first().click();
    await guy.locator('.sheet .ccard__input').fill('Sorting');
    await guy.getByRole('button', { name: /create folder/i }).click();
    await guy.getByRole('heading', { name: 'Sorting', level: 1 }).waitFor({ timeout: 5000 });
    // Each new task goes on top, so added last to first they read in order.
    await addVia(guy, ['four', 'three', 'two', 'one']);
    const is = async (want, what) => {
      const got = await outline(guy);
      if (got !== want) throw new Error(`${what}: expected “${want}”, got “${got}”`);
    };
    await is('one two three four', 'to begin with');
    const row = async (t) => (await guy.locator('li.row', { has: guy.locator('.row__title', { hasText: new RegExp(`^${t}$`) }) }).last().boundingBox()).height;
    const h = await row('one');
    // Down two rows, resting a second on each: it's only moved.
    await dragRow(guy, guyCtx, 'one', [[0, h, 1000], [0, h, 1000]]);
    await is('two three one four', 'down two rows with pauses');
    // Pulled right where it is: under the task above it.
    // (Well past where a swipe would arm: a row in the hand is dragged, never swiped into Ongoing.)
    await dragRow(guy, guyCtx, 'four', [[130, 0, 400]]);
    await is('two three one(four)', 'pulled right in place');
    if (await guy.locator('.ongoing').count()) throw new Error('pulling a held row right also swiped it into Ongoing');
    // Down a row, then right: under the one now above it.
    await dragRow(guy, guyCtx, 'two', [[0, h, 300], [70, 0, 400]]);
    await is('three(two) one(four)', 'down one, then pulled right');
    // Pulled right and taken back: nothing.
    await dragRow(guy, guyCtx, 'one', [[70, 0, 300], [-66, 0, 300]]);
    await is('three(two) one(four)', 'pulled right and back');
    // A subtask pulled left: its own task again, right after the one it was under.
    await dragRow(guy, guyCtx, 'two', [[-70, 0, 400]]);
    await is('three two one(four)', 'a subtask pulled left');
    await shot(guy, '31-dragging');
    // As cards they sit side by side: sideways only moves one, it never nests it.
    await guy.locator('[aria-label="Cards"]').first().click();
    await guy.waitForTimeout(600);
    const card = async (t) => guy.locator('li.row', { has: guy.locator('.row__title', { hasText: new RegExp(`^${t}$`) }) }).first().boundingBox();
    const [a, b] = [await card('three'), await card('two')];
    await dragRow(guy, guyCtx, 'three', [[b.x - a.x, b.y - a.y, 120]]);
    await is('two three one(four)', 'a card moved onto its neighbour');
    if (await guy.locator('.ongoing').count()) throw new Error('moving a card sideways swiped it into Ongoing');
    // Rested on another card for a moment, it goes under it (toasts from before are gone by now).
    await guy.locator('.toast').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    const [c, d] = [await card('three'), await card('two')];
    await dragRow(guy, guyCtx, 'three', [[d.x - c.x, d.y - c.y, 900]]);
    await is('two(three) one(four)', 'a card rested on another');
    await guy.locator('[aria-label="List"]').first().click();
  });

  await check('Folders: one rested on another goes inside it (Undo puts it back where it was); passing over only moves it', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldergrid .folderslot').first().waitFor({ timeout: 5000 });
    const names = () => guy.locator('.foldergrid .folderslot .foldercard__name').allInnerTexts();
    const before = await names();
    const [from, onto] = [before[before.length - 1], before[0]];
    const mid = async (name) => {
      const b = await guy.locator('.foldergrid .folderslot', { has: guy.locator('.foldercard__name', { hasText: new RegExp(`^${name}$`) }) }).boundingBox();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const cdp = await guyCtx.newCDPSession(guy);
    const a = await mid(from);
    const b = await mid(onto);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }] });
    await guy.waitForTimeout(500);
    for (let i = 1; i <= 14; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 14, y: a.y + ((b.y - a.y) * i) / 14, id: 1 }] });
      await guy.waitForTimeout(24);
    }
    // In the hand, from the moment it's picked up, it says how: hold to nest. Held still on one: a gray box opens in that
    // folder's card, and what's in the hand says it goes in.
    if (!/Hold to nest/.test(await guy.locator('.lift__hint').innerText().catch(() => ''))) throw new Error('no hint over the folder in the hand');
    await guy.locator('.foldercard > .dropgap').waitFor({ timeout: 3000 });
    await shot(guy, '39-folder-into-folder');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await guy.getByText(`${from} is in ${onto}`).waitFor({ timeout: 3000 });
    if ((await names()).includes(from)) throw new Error(`${from} is still among the top folders`);
    // dnd-kit's sensor eats clicks until 50 ms after a drag ends; a person's tap on Undo comes later.
    await guy.waitForTimeout(150);
    await guy.locator('.toast__action--undo').first().click();
    await guy.waitForTimeout(600);
    if ((await names()).join() !== before.join()) throw new Error(`Undo left ${(await names()).join(', ')}, not ${before.join(', ')}`);
  });

  await check('Subtasks in subtasks: unfolding a task shows its first layer; each subtask with its own unfolds them, as deep as they go', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await guy.getByRole('heading', { name: 'To do', level: 1 }).waitFor({ timeout: 5000 });
    const folder = guy.url();
    await addVia(guy, ['Plan the party']);
    await into(guy, guy.locator('li.row', { hasText: 'Plan the party' }).first());
    for (const kid of ['Invite people', 'Write the list', 'Ask for addresses']) {
      const add = guy.getByPlaceholder('Add a subtask').first();
      await add.fill(kid);
      await add.press('Enter');
      // Enter adds it and the cursor stays on the line, for the next one (the first time too).
      await guy.locator('.row__title', { hasText: kid }).first().waitFor({ timeout: 3000 });
      if (!(await add.evaluate((e) => e === document.activeElement))) throw new Error(`after Enter on “${kid}” the cursor left the add line`);
      const was = guy.url();
      await into(guy, guy.locator('li.row', { hasText: kid }).first());
      await guy.waitForURL((u) => u.href !== was, { timeout: 5000 });
      await guy.waitForTimeout(400);
    }
    await guy.goto(folder);
    const row = (t) => guy.locator('li.row', { has: guy.locator(':scope > .row__body .row__title', { hasText: t }) });
    const unfold = async (t) => {
      await row(t).locator(':scope > .row__body .meta--fold').first().click();
      await guy.waitForTimeout(350);
    };
    await unfold('Plan the party');
    if (!(await row('Invite people').count()) || (await row('Write the list').count())) throw new Error('unfolding the task should show its first layer, and only that');
    // A subtask let go on a folder (here its tab in the bar) is a task of its own there; Undo puts it back.
    // (Into view first, and measured once the page has stopped moving.)
    await row('Invite people').first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await guy.waitForTimeout(400);
    const name = await row('Invite people').first().locator(':scope > .row__body .row__title').boundingBox();
    const start = name && { x: name.x + Math.min(40, name.width / 2), y: name.y + name.height / 2 };
    // (A folder's tab that's in sight: a crowded bar scrolls.)
    const tab = await guy.evaluate(() => {
      for (const t of document.querySelectorAll('nav.tabbar [data-key^="l:"]')) {
        const r = t.getBoundingClientRect();
        if (r.left >= 0 && r.right <= innerWidth && r.width > 0) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      return null;
    });
    if (!start || !tab) throw new Error('no subtask row, or no folder in the bar, to try the drop with');
    // (The row is in place already, so the helper's own scroll moves nothing and its finger lands true.)
    await dragRow(guy, guyCtx, 'Invite people', [[tab.x - (name.x + 60), tab.y - start.y, 300]]);
    await guy.getByText(/Invite people: its own task/).waitFor({ timeout: 3000 });
    await guy.locator('.toast__action--undo').first().click();
    await guy.waitForTimeout(700);
    if (!(await guy.locator('li.row--nested', { hasText: 'Invite people' }).count())) throw new Error('Undo did not put the subtask back under its task');
    await unfold('Invite people');
    await unfold('Write the list');
    const deep = await row('Ask for addresses').first().evaluate((e) => {
      let d = 0;
      for (let n = e.parentElement.closest('li.row'); n; n = n.parentElement.closest('li.row')) d++;
      return d;
    });
    if (deep !== 3) throw new Error(`the deepest subtask sits inside ${deep} tasks, not 3`);
    await shot(guy, '38-nested');
    // Folding one level puts away what's under it.
    await unfold('Invite people');
    if (await row('Write the list').count()) throw new Error('folding a subtask left its own in sight');
  });

  await check('A subtask swiped right where it is unfolded goes into Ongoing inside its task (its own card on the task’s page, not the folder’s); swiped left there, it comes out', async () => {
    const folder = guy.url();
    const sub = () => guy.locator('li.row--nested', { has: guy.locator(':scope > .row__body .row__title', { hasText: 'Invite people' }) });
    if (!(await sub().count())) throw new Error('the task’s subtasks are not unfolded');
    // (By its name: mid-row is its own "0/1", and a swipe never starts on a control.)
    await swipeRow(guy, guyCtx, sub().locator(':scope > .row__body .row__title').first(), 150);
    // Under its task it stays, marked; the folder's card doesn't take it.
    await sub().locator(':scope > .row__body .meta--ongoing').first().waitFor({ timeout: 3000 });
    if (await guy.locator('.ongoing li.row', { hasText: 'Invite people' }).count()) throw new Error('the subtask went into the folder’s Ongoing card');
    await shot(guy, '38b-subtask-ongoing');
    await waitFor(async () => (await guy.locator('.toast').count()) === 0, 8000, 'the toasts to go');
    // Inside its task: the task's page has its own Ongoing card, and the subtask is there, not in the list.
    await into(guy, guy.locator('li.row:not(.row--nested)', { has: guy.locator(':scope > .row__body .row__title', { hasText: 'Plan the party' }) }).first());
    await guy.waitForURL((u) => u.href !== folder, { timeout: 5000 });
    const card = guy.locator('.ongoing');
    await card.locator('li.row', { hasText: 'Invite people' }).waitFor({ timeout: 5000 });
    const outside = await guy.locator('li.row:not(.ongoing li.row) > .row__body .row__title', { hasText: 'Invite people' }).count();
    if (outside) throw new Error('the subtask is in its task’s card and in the list of subtasks too');
    await shot(guy, '38c-task-ongoing');
    await swipeRow(guy, guyCtx, card.locator('li.row > .row__body .row__title', { hasText: 'Invite people' }).first(), -150);
    await card.waitFor({ state: 'detached', timeout: 3000 });
    await guy.locator('li.row > .row__body .row__title', { hasText: 'Invite people' }).first().waitFor({ timeout: 3000 });
    // (Back where the next check starts: the folder, the task unfolded, no toasts.)
    await waitFor(async () => (await guy.locator('.toast').count()) === 0, 8000, 'the toasts to go');
    await guy.goto(folder);
    await guy.locator('li.row:not(.row--nested)', { hasText: 'Plan the party' }).first().waitFor({ timeout: 5000 });
    if (!(await sub().count())) {
      await guy.locator('li.row:not(.row--nested)', { has: guy.locator(':scope > .row__body .row__title', { hasText: 'Plan the party' }) }).locator(':scope > .row__body .meta--fold').first().click();
      await sub().first().waitFor({ timeout: 3000 });
    }
  });

  await check('A task or a subtask is renamed where it is: a tap writes its name (Enter keeps it, Undo and Esc put it back); a second tap goes in', async () => {
    const row = (t) => guy.locator('li.row', { has: guy.locator(':scope > .row__body .row__title', { hasText: t }) });
    const name = (t) => row(t).first().locator(':scope > .row__body .row__title');
    const here = guy.url();
    if (!(await row('Invite people').count())) throw new Error('the task’s subtasks are not unfolded');
    await name('Invite people').tap();
    await guy.locator('.row__titleinput').waitFor({ timeout: 3000 }); // (a tap writes the name after a beat: WRITE_WAIT_MS)
    if (guy.url() !== here) throw new Error('a tap on a subtask left the page');
    if (!(await guy.evaluate(() => document.activeElement?.matches('li.row--nested .row__titleinput')))) throw new Error('a tap on a subtask did not put the cursor in its name');
    await shot(guy, '38a-subtask-rename');
    await guy.keyboard.press('End');
    await guy.keyboard.type(' over');
    await guy.keyboard.press('Enter');
    await name('Invite people over').waitFor({ timeout: 3000 });
    await guy.getByText('Renamed').waitFor({ timeout: 3000 });
    await guy.locator('.toast__action--undo').first().click();
    await guy.waitForTimeout(500);
    if (await row('Invite people over').count()) throw new Error('Undo did not put the old name back');
    // Esc: what was typed is dropped.
    await guy.waitForTimeout(500);
    await name('Invite people').tap();
    await guy.locator('.row__titleinput').waitFor({ timeout: 3000 });
    await guy.keyboard.type('zzz');
    await guy.keyboard.press('Escape');
    await guy.waitForTimeout(300);
    if ((await guy.locator('.row__title', { hasText: 'zzz' }).count()) || guy.url() !== here) throw new Error('Esc did not put the name back and stay');
    // A phone's row has no › (a mouse's does): two taps are the way in.
    if (await row('Invite people').first().locator(':scope > .row__open').isVisible()) throw new Error('a phone’s row still shows the ›');
    // A task is written the same way (and on its page, so are its subtasks); two taps go in.
    await guy.goto(here);
    await name('Plan the party').tap();
    await guy.locator('.row__titleinput').waitFor({ timeout: 3000 }); // (a tap writes the name after a beat: WRITE_WAIT_MS)
    if (guy.url() !== here || !(await guy.evaluate(() => document.activeElement?.matches('.row__titleinput')))) throw new Error('a tap on a task did not write its name');
    await guy.keyboard.press('Escape');
    await guy.waitForTimeout(500);
    await into(guy, row('Plan the party').first());
    await guy.waitForURL((u) => u.href !== here, { timeout: 5000 });
    const page = guy.url();
    const box = await name('Invite people').boundingBox();
    await guy.touchscreen.tap(box.x + 20, box.y + box.height / 2);
    await guy.locator('.row__titleinput').waitFor({ timeout: 3000 }); // (a tap writes the name after a beat: WRITE_WAIT_MS)
    if (guy.url() !== page || !(await guy.evaluate(() => document.activeElement?.matches('.row__titleinput')))) throw new Error('on its task’s page a tap on a subtask did not write its name');
    await guy.keyboard.press('Escape');
    await guy.waitForTimeout(600);
    // Two taps go straight in: no field (and no keyboard) comes up between them.
    await guy.evaluate(() => {
      const w = window;
      w.__wrote = false;
      new MutationObserver(() => document.querySelector('.row__titleinput') && (w.__wrote = true)).observe(document.body, { subtree: true, childList: true });
    });
    await guy.touchscreen.tap(box.x + 20, box.y + box.height / 2);
    await guy.waitForTimeout(120);
    await guy.touchscreen.tap(box.x + 20, box.y + box.height / 2);
    await guy.waitForURL((u) => u.href !== page, { timeout: 5000 });
    if ((await guy.locator('.hero__titleinput').inputValue()) !== 'Invite people') throw new Error('two taps on a subtask did not go into it');
    if (await guy.evaluate(() => window.__wrote)) throw new Error('two taps wrote the name on the way in');
  });

  await check('A colour of its own: a task and a subtask are coloured from their "…" menus; its card takes it; white takes it off; one of our own making is kept to use again; Hila sees them', async () => {
    // (Still on Invite people's page, after two taps on it.)
    await guy.goBack();
    await guy.locator('.hero--item').waitFor({ timeout: 5000 });
    const row = (p, t) => p.locator('li.row', { has: p.locator(':scope > .row__body .row__title', { hasText: t }) }).first();
    const tint = (p, t) => row(p, t).evaluate((e) => { const l = e.querySelector(':scope > .row__tint'); return l ? getComputedStyle(l).backgroundColor : null; });
    const pick = async (t, c) => {
      await row(guy, t).locator(':scope > .row__more').click();
      await guy.locator(`.sheet .swatch[aria-label="${c}"]`).click();
      await guy.waitForTimeout(500);
    };
    // A subtask, from its row on its task's page.
    await pick('Invite people', 'pale mint');
    if ((await tint(guy, 'Invite people')) !== 'rgb(185, 239, 203)') throw new Error(`the subtask’s row is ${await tint(guy, 'Invite people')}, not pale mint`);
    await guy.getByText('Color: pale mint').waitFor({ timeout: 3000 });
    // The task, from the Color chip on its page: its card takes it.
    const more = guy.locator('.echip--expand');
    if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
    await guy.locator('.echip', { hasText: 'Color' }).click();
    await guy.locator('.panel .swatch[aria-label="pale amber"]').click();
    await guy.waitForTimeout(300);
    const card = await guy.locator('.hero--item').evaluate((e) => getComputedStyle(e).backgroundColor);
    if (card !== 'rgb(249, 220, 169)') throw new Error(`the task’s card is ${card}, not pale amber`);
    await shot(guy, '38b-colours-page');
    await guy.keyboard.press('Escape');
    // In its folder: the task's row is pale amber, and its subtask, unfolded in it, pale mint.
    await guy.locator('.crumbs__go', { hasText: 'To do' }).click();
    await guy.getByRole('heading', { name: 'To do', level: 1 }).waitFor({ timeout: 5000 });
    if ((await tint(guy, 'Plan the party')) !== 'rgb(249, 220, 169)' || (await tint(guy, 'Invite people')) !== 'rgb(185, 239, 203)') throw new Error('in the folder the rows lost their colours');
    await shot(guy, '38c-colours');
    // My person sees them.
    await hila.goto(guy.url());
    await waitFor(async () => (await tint(hila, 'Plan the party')) === 'rgb(249, 220, 169)', 15000, 'Hila seeing the colour');
    // White: none of its own again; Undo brings it back.
    await pick('Plan the party', 'white');
    if ((await tint(guy, 'Plan the party')) !== null) throw new Error('white did not take the colour off');
    await guy.locator('.toast__action--undo').first().click();
    await guy.waitForTimeout(500);
    if ((await tint(guy, 'Plan the party')) !== 'rgb(249, 220, 169)') throw new Error('Undo did not bring the colour back');
    // One of our own making, from the last slot: a navy comes back lightened until ink reads on
    // it, and is offered again under the palette, here and on a folder.
    await row(guy, 'Plan the party').locator(':scope > .row__more').click();
    await guy.locator('.sheet .swatch--own input').fill('#000080');
    await guy.getByText('Color: your own').waitFor({ timeout: 3000 });
    const made = await tint(guy, 'Plan the party');
    if (made !== 'rgb(103, 151, 255)') throw new Error(`a navy of our own became ${made}, not the blue ink reads on`);
    await waitFor(async () => (await tint(hila, 'Plan the party')) === made, 15000, 'Hila seeing our own colour');
    await shot(guy, '38d-colour-own');
    // A folder: the palette's fourteen, the slot, and what I made before.
    await guy.locator('.hero').click({ position: { x: 150, y: 150 } });
    const n = await guy.locator('.hero__pick .swatch[role="radio"]:not([aria-label^="Your own"])').count();
    if (n !== 14) throw new Error(`a folder is offered ${n} of the palette, not 14`);
    if ((await guy.locator('.hero__pick .swatch--own').count()) !== 1) throw new Error('a folder has no slot for a colour of our own');
    if ((await guy.locator('.hero__pick .swatch[aria-label="Your own, #6797ff"]').count()) !== 1) throw new Error('the colour I made is not offered again');
    await shot(guy, '38e-colour-history');
    await guy.keyboard.press('Escape');
  });

  await check('A row’s “…” menu has everything the task can be set to: changed there without going in, and one Undo takes it all back', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await addVia(guy, ['Mend the gate']);
    const row = guy.locator('li.row', { hasText: 'Mend the gate' }).first();
    const chip = (t) => guy.locator('.sheet .echip', { hasText: t }).first();
    const open = async () => {
      await row.locator(':scope > .row__more').click();
      await chip('Urgent').waitFor({ timeout: 3000 });
    };
    const shut = async () => {
      await guy.locator('.sheet__close').click();
      await guy.locator('.sheet').first().waitFor({ state: 'detached', timeout: 4000 });
    };
    await open();
    for (const t of ['Date', 'Urgent', 'Who', 'Ours', 'Ongoing', 'Stock', 'Tags', 'Highlight', 'Photo']) {
      if (!(await chip(t).count())) throw new Error(`the menu has no ${t}: ${(await guy.locator('.sheet .echip').allInnerTexts()).join(', ')}`);
    }
    if (await guy.locator('.sheet .echip--expand').count()) throw new Error('some of the settings are behind an arrow');
    await chip('Urgent').click();
    await chip('Who').click();
    await guy.locator('.sheet .panel .option', { hasText: 'Together' }).click();
    await chip('Ongoing').click();
    await shot(guy, '38f-row-menu');
    if (!/\/l\//.test(new URL(guy.url()).pathname)) throw new Error('setting it left the folder');
    await shut();
    await guy.locator('.toast', { hasText: 'Changed “Mend the gate”' }).locator('.toast__action--undo').click();
    await guy.waitForTimeout(500);
    await open();
    if ((await chip('Urgent').getAttribute('aria-pressed')) !== 'false') throw new Error('Undo left it urgent');
    if (!(await chip('Who').count())) throw new Error('Undo left who does it');
    if (await guy.locator('.sheet .echip.is-set', { hasText: 'Ongoing' }).count()) throw new Error('Undo left it in Ongoing');
    // Looked at, nothing changed: nothing said.
    await guy.locator('.toast').first().waitFor({ state: 'detached', timeout: 9000 }).catch(() => {});
    await shut();
    if (await guy.locator('.toast', { hasText: 'Changed' }).count()) throw new Error('it says “Changed” when nothing was');
  });

  await check('A copied picture is pasted straight on: on a task’s page, in a folder, in New, and on the row being renamed; words in a field stay words', async () => {
    await guyCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
    const png = readFileSync(fileURLToPath(new URL('./fixtures/photo.png', import.meta.url))).toString('base64');
    // The real clipboard and the real keys, as on a computer.
    const copy = (text) =>
      guy.evaluate(
        async ([b64, t]) => {
          const image = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' });
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': image, ...(t ? { 'text/plain': new Blob([t], { type: 'text/plain' }) } : {}) })]);
        },
        [png, text],
      );
    const paste = () => guy.keyboard.press('ControlOrMeta+v');
    const prints = guy.locator('.column > .photos .photos__print img');
    const count = async (n, what) => {
      await waitFor(async () => (await prints.count()) === n, 5000, `${n} photo(s): ${what}`);
    };
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await addVia(guy, ['Glue the vase']);
    // On the folder, with the cursor nowhere; Undo takes it off again.
    await copy();
    await paste();
    await guy.locator('.toast', { hasText: 'Photo added to To do' }).waitFor({ timeout: 5000 });
    await count(1, 'pasted on the folder');
    await guy.locator('.toast', { hasText: 'Photo added' }).locator('.toast__action--undo').click();
    await count(0, 'after Undo');
    // With the cursor in a row's name, it goes on that task, not on the folder.
    const row = guy.locator('li.row', { hasText: 'Glue the vase' }).first();
    await row.locator(':scope > .row__body .row__title').click();
    await guy.waitForFunction(() => document.activeElement?.matches('li.row input, li.row textarea, li.row [contenteditable]'), null, { timeout: 4000 });
    await paste();
    await guy.locator('.toast', { hasText: 'Photo added to Glue the vase' }).waitFor({ timeout: 5000 });
    await count(0, 'on the folder, when it was for a row');
    await guy.keyboard.press('Escape');
    // On the task's page; from its note too, unless words came with it.
    await guy.goto(`${url}/i/${await row.getAttribute('data-id')}`);
    await count(1, 'on the task');
    await paste();
    await count(2, 'pasted on its page');
    const note = guy.locator('.column > textarea.notes');
    await note.click();
    await paste();
    await count(3, 'pasted with the cursor in its note');
    await copy('Two parts epoxy');
    await paste();
    await guy.waitForTimeout(600);
    if ((await note.inputValue()) !== 'Two parts epoxy') throw new Error(`the note reads “${await note.inputValue()}”`);
    await count(3, 'words pasted into its note');
    await shot(guy, '38g-pasted-photos');
    // In New: Enter straight after the paste still keeps it, and the page under it gets nothing.
    await copy();
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await plus(guy);
    await guy.locator('.composer__input').fill('Frame the print');
    await paste();
    await guy.locator('.composer__photos img').waitFor({ timeout: 5000 });
    await paste();
    await guy.keyboard.press('Enter');
    await guy.locator('.composer').waitFor({ state: 'detached', timeout: 5000 });
    await count(0, 'on the folder under New');
    const made = guy.locator('li.row', { hasText: 'Frame the print' }).first();
    await guy.goto(`${url}/i/${await made.getAttribute('data-id')}`);
    await count(2, 'on the task made in New');
  });

  let recoveryCode = null;
  await check('Recovery: Guy makes a code; a brand-new phone comes back as Guy, private things and all', async () => {
    await guy.goto(`${url}/settings`);
    await guy.locator('.optrow', { hasText: 'Recovery code' }).click();
    await guy.getByRole('button', { name: 'Make my recovery code' }).click();
    const codeEl = guy.locator('.recovery__code');
    await codeEl.waitFor({ timeout: 15000 });
    const code = (await codeEl.innerText()).trim();
    if (!/^[2-9A-Z]{5}(-[2-9A-Z]{5}){3}$/.test(code)) throw new Error(`odd code: ${code}`);
    recoveryCode = code;
    await shot(guy, '40-recovery-code');
    await guy.getByRole('switch', { name: 'I’ve saved it' }).click();
    await guy.getByRole('button', { name: 'Done', exact: true }).click();
    await guy.locator('.optrow', { hasText: 'Recovery code' }).getByText(/^Made /).waitFor({ timeout: 5000 });

    const freshCtx = await browser.newContext(phone);
    const fresh = await freshCtx.newPage();
    try {
      await fresh.goto(url);
      await fresh.getByRole('button', { name: 'Recover my account' }).click();
      await fresh.getByRole('textbox', { name: 'Recovery code' }).fill(code.toLowerCase());
      await shot(fresh, '41-recover');
      await fresh.getByRole('button', { name: 'Recover', exact: true }).click();
      await fresh.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor({ timeout: 20000 });
      // His Private task (sealed with his own key) is here: the key came back.
      await fresh.goto(`${url}/lists`);
      await fresh.locator('.foldercard__name', { hasText: /^To do$/ }).click();
      await fresh.locator('.row__title', { hasText: 'Ring for Hila' }).waitFor({ timeout: 20000 });
      await shot(fresh, '42-recovered');
      // A wrong code says so.
      const other = await browser.newContext(phone);
      const o = await other.newPage();
      await o.goto(url);
      await o.getByRole('button', { name: 'Recover my account' }).click();
      await o.getByRole('textbox', { name: 'Recovery code' }).fill('22222-22222-22222-22222');
      await o.getByRole('button', { name: 'Recover', exact: true }).click();
      await o.getByText(/No account has that recovery code/).waitFor({ timeout: 15000 });
      await other.close();
    } finally {
      await freshCtx.close();
    }
  });

  // ---------- Going back in time, and the off-site copy
  await check('Go back in time: a task deleted since comes back, on both phones; what was added since stays', async () => {
    await guy.goto(`${url}/lists`);
    await guy.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await addVia(guy, ['Keep me safe']);
    await guy.locator('.row__title', { hasText: 'Keep me safe' }).waitFor({ timeout: 5000 });
    const folder = guy.url();
    await guy.waitForTimeout(1500);
    const then = Date.now();
    await guy.waitForTimeout(1500);
    await guy.locator('li.row', { hasText: 'Keep me safe' }).first().locator(':scope > .row__more').click();
    await guy.locator('.sheet').getByRole('button', { name: /^Delete/ }).click();
    await guy.locator('.row__title', { hasText: 'Keep me safe' }).waitFor({ state: 'detached', timeout: 5000 });
    await addVia(guy, ['Added after']);
    await waitFor(() => guy.locator('.syncdot--synced').count(), 20000, 'guy synced');
    await guy.goto(`${url}/settings`);
    await guy.locator('.optrow', { hasText: 'Go back in time' }).click();
    await guy.getByLabel('Go back to').fill(new Date(then - new Date(then).getTimezoneOffset() * 60_000).toISOString().slice(0, 19));
    await guy.getByRole('button', { name: 'See what’s different' }).click();
    await guy.getByText(/Gone since: 1 task\./).waitFor({ timeout: 20000 });
    await guy.locator('.sheet .hint', { hasText: 'Keep me safe' }).waitFor({ timeout: 3000 });
    await shot(guy, '43-rewind');
    await guy.getByRole('button', { name: 'Bring back what’s gone' }).click();
    await guy.getByText(/1 thing is back as on/).waitFor({ timeout: 5000 });
    await guy.goto(folder);
    await guy.locator('.row__title', { hasText: 'Keep me safe' }).waitFor({ timeout: 5000 });
    await guy.locator('.row__title', { hasText: 'Added after' }).waitFor({ timeout: 5000 });
    // Hila gets it back too (it was shared).
    await hila.goto(`${url}/lists`);
    await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
    await hila.locator('.row__title', { hasText: 'Keep me safe' }).waitFor({ timeout: 15000 });
  });

  await check('Off-site copy: its key reads the sealed log and nothing else; the copy opens with a recovery code, with no hub', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'gila-copy-'));
    const node = (args, env = {}) => execFileSync('node', args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      await guy.goto(`${url}/settings`);
      await guy.locator('.optrow', { hasText: 'Off-site copy' }).click();
      await guy.getByRole('button', { name: 'Turn it on' }).click();
      await guy.locator('.copy__value').nth(2).waitFor({ timeout: 10000 });
      const [hub, household, token] = await guy.locator('.copy__value').allInnerTexts();
      await shot(guy, '44-copy');
      await guy.getByRole('button', { name: 'Done', exact: true }).click();
      const env = { GILA_HUB_URL: hub, GILA_HOUSEHOLD_ID: household, GILA_BACKUP_TOKEN: token };
      if (!/^✓ \d+ new, \d+ in all, 1 recovery copy/.test(node(['scripts/backup.mjs', 'pull', dir], env))) throw new Error('the first pull took nothing');
      if (!/^✓ 0 new/.test(node(['scripts/backup.mjs', 'pull', dir], env))) throw new Error('a second pull took the same things again');
      node(['scripts/backup.mjs', 'check', dir]);
      // The key is for the sealed log alone, and a wrong one gets nothing.
      const api = (path, t) => fetch(`${url}/api/h/${household}/${path}`, { headers: { authorization: `Bearer ${t}` } });
      if ((await api('stats', token)).status !== 401) throw new Error('the copy’s key opens more than the log');
      if ((await api('export', 'x'.repeat(43))).status !== 401) throw new Error('a wrong key reads the log');
      // Nothing in the copy is readable as it is.
      if (/Ring for Hila|Keep me safe/.test(readFileSync(resolve(dir, 'ops/000000.jsonl'), 'utf8'))) throw new Error('the copy holds readable words');
      // The line in Settings says it ran.
      await guy.reload();
      await guy.locator('.optrow', { hasText: 'Off-site copy' }).getByText(/^Last copy: /).waitFor({ timeout: 8000 });
      // With Guy's code and no hub at all: his things, his private ones too.
      const out = resolve(dir, 'opened.json');
      node(['scripts/backup-open.mjs', dir, out], { GILA_RECOVERY_CODE: recoveryCode });
      const titles = JSON.parse(readFileSync(out, 'utf8')).data.item.map((i) => i.title);
      for (const t of ['Ring for Hila', 'Keep me safe']) if (!titles.some((title) => title.includes(t))) throw new Error(`the opened copy lacks "${t}"`);

      // The hub is lost: a new one (another relay, empty), the copy put into it, a new phone, the code.
      if (server) {
        const port = PORT + 1;
        const state = mkdtempSync(resolve(tmpdir(), 'gila-hub2-'));
        const second = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', String(port + 1000), '--persist-to', state, '--show-interactive-dev-session=false'], {
          cwd: root,
          env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' },
          stdio: 'ignore',
          detached: true,
        });
        const newHub = `http://127.0.0.1:${port}`;
        const freshCtx = await browser.newContext(phone);
        try {
          await waitFor(async () => (await fetch(`${newHub}/api/health`)).ok, 90000, 'the second relay');
          node(['scripts/backup.mjs', 'restore', dir, newHub]);
          const fresh = await freshCtx.newPage();
          await fresh.goto(newHub);
          await fresh.getByRole('button', { name: 'Recover my account' }).click();
          await fresh.getByRole('textbox', { name: 'Recovery code' }).fill(recoveryCode);
          await fresh.getByRole('button', { name: 'Recover', exact: true }).click();
          await fresh.getByRole('heading', { name: /Guy!/, level: 1 }).waitFor({ timeout: 20000 });
          await fresh.goto(`${newHub}/lists`);
          await fresh.locator('.foldercard__name', { hasText: /^To do$/ }).click();
          await fresh.locator('.row__title', { hasText: 'Ring for Hila' }).waitFor({ timeout: 20000 });
          await fresh.locator('.row__title', { hasText: 'Keep me safe' }).waitFor({ timeout: 5000 });
          await shot(fresh, '45-new-hub');
          // A hub in use never takes a copy over what it holds.
          let refused = false;
          try {
            node(['scripts/backup.mjs', 'restore', dir, newHub]);
          } catch (e) {
            refused = /already in use/.test(String(e.stderr));
          }
          if (!refused) throw new Error('a copy was put over a hub in use');
        } finally {
          await freshCtx.close();
          try {
            process.kill(-second.pid, 'SIGTERM');
          } catch {
            second.kill('SIGTERM');
          }
          rmSync(state, { recursive: true, force: true });
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---------- WhatsApp: a message to the hub's contact, signed as Meta signs it
  if (wa.server) {
    let n = 0;
    const post = (body, secret = wa.secret) => {
      const raw = JSON.stringify(body);
      return fetch(`${url}/api/whatsapp`, { method: 'POST', body: raw, headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` } });
    };
    const hook = (m) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: wa.phone }, messages: [m] } }] }] });
    /** Send it, and give back what the contact answered (null: nothing). */
    const send = async (from, m) => {
      const before = wa.said.length;
      const msg = { from, id: `wamid.${Date.now()}.${n++}`, timestamp: String(Math.floor(Date.now() / 1000)), ...m };
      const res = await post(hook(msg));
      if (res.status !== 200) throw new Error(`the webhook said ${res.status}`);
      return Object.assign(wa.said[before] ?? { none: true }, { msg });
    };
    const write = (from, body) => send(from, { type: 'text', text: { body } });
    const tap = (from, id) => send(from, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id } } });
    const buttonsOf = (a) => a.interactive.action.buttons.map((b) => b.reply);
    const [GUY, HILA, STRANGER] = ['972500000001', '972500000002', '972500000003'];
    const connect = async (p, from, folders) => {
      await p.goto(`${url}/settings`);
      await p.getByRole('button', { name: /Connect my WhatsApp/ }).click();
      const codeEl = p.locator('.sheet .codepanel__code');
      await codeEl.waitFor({ timeout: 10000 });
      await p.waitForTimeout(500);
      if (from === GUY) await shot(p, '90-whatsapp-connect');
      const hi = await write(from, `Gila Hub ${(await codeEl.textContent()).trim()}`);
      if (!/^✓ Connected/.test(hi.text?.body ?? '')) throw new Error(`not connected: ${JSON.stringify(hi)}`);
      await p.getByRole('dialog', { name: /Which folders/ }).waitFor({ timeout: 10000 });
      for (const f of folders) await p.getByRole('switch', { name: `Offer ${f}`, exact: true }).click();
      await p.waitForTimeout(400);
      if (from === GUY) await shot(p, '91-whatsapp-folders');
      await p.getByRole('button', { name: /^Done$/ }).click();
      await p.getByText(new RegExp(`ending ${from.slice(-4)}`)).waitFor({ timeout: 5000 });
      await p.waitForTimeout(1000);
      if (from === GUY) {
        await p.getByText(/Folders it offers/).scrollIntoViewIfNeeded();
        await shot(p, '92-whatsapp-settings');
      }
    };
    const has = async (p, title) => (await p.locator('.row__title', { hasText: title }).count()) > 0;

    await check('WhatsApp: a code from Settings connects each phone, and nobody else is answered', async () => {
      const policy = await fetch(`${url}/api/privacy`);
      if (!policy.ok || !/text\/html/.test(policy.headers.get('content-type')) || !(await policy.text()).includes('Having it removed')) throw new Error('no privacy page for Meta');
      await connect(guy, GUY, ['Shopping', 'Chores', 'To do']);
      await connect(hila, HILA, ['Shopping']);
      if (!(await write(STRANGER, 'hello')).none) throw new Error('a stranger was answered');
      if ((await post(hook({ from: GUY, id: 'forged', type: 'text', text: { body: 'forged' } }), 'wrong')).status !== 403) throw new Error('an unsigned message was taken in');
    });

    await check('WhatsApp: a folder named in the message, in Hebrew, is added on both phones', async () => {
      for (const p of [guy, hila]) {
        await p.goto(`${url}/lists`);
        await p.locator('.foldercard__name', { hasText: /^Chores$/ }).click();
      }
      const a = await write(GUY, 'Chores: להתקשר לאינסטלטור מחר ב-10');
      if (a.text?.body !== '✓ Chores · מחר, 10:00') throw new Error(`it said ${JSON.stringify(a.text)}`);
      // WhatsApp sends one again when it isn't sure: still once.
      await post(hook(a.msg));
      for (const p of [guy, hila]) {
        await waitFor(() => has(p, 'להתקשר לאינסטלטור'), 15000, 'the plumber');
        if ((await p.locator('.row__title', { hasText: 'להתקשר לאינסטלטור' }).count()) !== 1) throw new Error('added twice');
      }
      await shot(hila, '93-whatsapp-added');
    });

    await check('WhatsApp: no folder named, it asks; a tap puts it there, and More… lists the rest', async () => {
      await hila.goto(`${url}/lists`);
      await hila.locator('.foldercard__name', { hasText: /^To do$/ }).click();
      const q = await write(GUY, 'sponges');
      const first = buttonsOf(q);
      if (first.map((b) => b.title).join() !== 'Chores,🔒 Only me,More…') throw new Error(`it offered ${first.map((b) => b.title)}`);
      const all = await tap(GUY, first[2].id);
      const rows = all.interactive.action.sections[0].rows;
      if (rows.map((r) => r.title).join() !== 'Shopping,Chores,To do,🔒 Only me') throw new Error(`More… had ${rows.map((r) => r.title)}`);
      const done = await send(GUY, { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: rows[2].id } } });
      if (done.text?.body !== '✓ To do') throw new Error(`it said ${JSON.stringify(done.text)}`);
      await waitFor(() => has(hila, 'sponges'), 15000, 'sponges on hila');
    });

    await check('WhatsApp: Only me, tapped or left unanswered, never reaches the other phone', async () => {
      const seen = [];
      const cdp = await hilaCtx.newCDPSession(hila);
      await cdp.send('Network.enable');
      cdp.on('Network.webSocketFrameReceived', (f) => seen.push(f.response.payloadData));
      await hila.goto(`${url}/`);
      await guy.goto(`${url}/`);
      const a = await tap(GUY, buttonsOf(await write(GUY, 'surprise party'))[1].id);
      if (a.text?.body !== '✓ 🔒 Only me') throw new Error(`it said ${JSON.stringify(a.text)}`);
      await write(GUY, 'nobody picked');
      await guy.getByText(/From WhatsApp.*nobody picked/).waitFor({ timeout: 20000 });
      const store = (p) =>
        p.evaluate(
          () =>
            new Promise((resolve) => {
              const r = indexedDB.open('gila-hub');
              r.onsuccess = () => {
                const names = [...r.result.objectStoreNames];
                const tx = r.result.transaction(names, 'readonly');
                Promise.all(names.map((s) => new Promise((ok) => (tx.objectStore(s).getAll().onsuccess = (e) => ok(e.target.result))))).then((all) => resolve(JSON.stringify(all)));
              };
            }),
        );
      const mine = await store(guy);
      if (!mine.includes('surprise party') || !mine.includes('nobody picked')) throw new Error('not on Guy’s own phone');
      await hila.waitForTimeout(2500);
      const hers = await store(hila);
      if (/surprise party|nobody picked/.test(hers) || seen.some((f) => /surprise party|nobody picked/.test(f))) throw new Error('it reached Hila');
    });

    await check('WhatsApp: both apps closed, it waits for one to open', async () => {
      await guy.goto('about:blank');
      await hila.goto('about:blank');
      await write(HILA, 'Shopping: חלב סויה');
      await guy.goto(`${url}/shop`);
      await waitFor(() => has(guy, 'חלב סויה'), 20000, 'what Hila sent, on Guy’s phone');
      await shot(guy, '94-whatsapp-later');
    });

    await check('WhatsApp: an answer Meta took and couldn’t deliver is said in Settings, until one gets through', async () => {
      const became = (status, code) => post({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: wa.phone }, statuses: [{ id: 'out', status, ...(code ? { errors: [{ code }] } : {}) }] } }] }] });
      await became('failed', 131026);
      await write(GUY, 'private: still trying');
      await guy.goto(`${url}/settings`);
      await guy.getByText(/couldn’t answer last time \(131026\)/).waitFor({ timeout: 5000 });
      await became('delivered');
      await guy.goto(`${url}/settings`);
      await guy.getByText(/ending 0001/).waitFor({ timeout: 5000 });
    });

    await check('WhatsApp: Disconnect, and it no longer knows the phone', async () => {
      await guy.goto(`${url}/settings`);
      await guy.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await guy.getByRole('button', { name: /Connect my WhatsApp/ }).waitFor({ timeout: 5000 });
      if (!(await write(GUY, 'hello?')).none) throw new Error('it still answers');
    });
  }

  // ---------- Desktop
  const desk = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const deskPage = await desk.newPage();
  await deskPage.goto(url);
  await deskPage.waitForTimeout(1500);
  // The live cursor (a computer's) must never stand between the mouse and the page.
  await deskPage.mouse.move(640, 430);
  const hit = await deskPage.evaluate(() => {
    const e = document.elementFromPoint(640, 430);
    return { tag: e?.tagName, cls: String(e?.className ?? ''), pe: getComputedStyle(document.documentElement).pointerEvents, live: !!document.querySelector('.livecursor') };
  });
  if (hit.tag === 'HTML' || /livecursor/.test(hit.cls) || hit.pe === 'none') throw new Error(`the cursor blocks the page: ${JSON.stringify(hit)}`);
  console.log('· ✓ Desktop: the live cursor draws over the page without taking its clicks');
  // …and the system's pointer never shows anywhere on the page (the live one is the only cursor).
  const leaks = await deskPage.evaluate(() => {
    if (!document.documentElement.classList.contains('has-livecursor')) return ['no live cursor'];
    return [document.documentElement, ...document.querySelectorAll('*')].filter((e) => !/^url\("data:image\/gif;base64,R0lGOD[^)]*\) 0 0, none$/.test(getComputedStyle(e).cursor)).map((e) => e.tagName + '.' + String(e.className).slice(0, 30));
  });
  if (leaks.length) throw new Error(`the system cursor shows on: ${leaks.slice(0, 5).join(', ')}`);
  console.log('· ✓ Desktop: the system pointer is hidden everywhere');
  await shot(deskPage, '11-desktop-welcome');
  await desk.close();
} finally {
  await browser.close();
  wa.server?.close();
  if (server) {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      server.kill('SIGTERM');
    }
  }
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll end-to-end checks passed. Screenshots in', shots);
process.exit(0);
