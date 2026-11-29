// The off-site copy of a Gila Hub: fetched from the hub, and put back into a new one.
//
//   node scripts/backup.mjs pull <dir>            add what the hub has had since the last pull
//   node scripts/backup.mjs check <dir>           is the copy whole?
//   node scripts/backup.mjs restore <dir> <url>   put the copy into a hub that holds nothing yet
//
// `pull` reads GILA_HUB_URL, GILA_HOUSEHOLD_ID and GILA_BACKUP_TOKEN (Settings → Your data →
// Off-site copy shows all three). Everything in the copy is still sealed: it can't be read
// without a recovery code, which is never given to this script. See docs/08-BACKUP.md.
//
// Node's own modules only: the nightly job runs this file as it is, with nothing installed.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Entries per file: small enough to open, and only the last file changes from night to night. */
const CHUNK = 2000;
/** About this much per request when putting a copy back. */
const BATCH_BYTES = 1_000_000;

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};

const chunkName = (n) => `${String(n).padStart(6, '0')}.jsonl`;
const readJSON = (path, otherwise) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : otherwise);
const writeJSON = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);

/** Every entry of a copy, in order. */
export function readOps(dir) {
  const opsDir = join(dir, 'ops');
  if (!existsSync(opsDir)) return [];
  return readdirSync(opsDir)
    .filter((f) => /^\d{6}\.jsonl$/.test(f))
    .sort()
    .flatMap((f) =>
      readFileSync(join(opsDir, f), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    );
}

/** A copy read whole, and found whole: every entry it says it has, in order, none twice. */
export function readCopy(dir) {
  const manifest = readJSON(join(dir, 'manifest.json'), null);
  if (!manifest || manifest.app !== 'gila-hub-copy') throw new Error(`No copy of a Gila Hub in ${dir}`);
  const ops = readOps(dir);
  if (ops.length !== manifest.count) throw new Error(`The copy says ${manifest.count} entries and holds ${ops.length}`);
  for (let i = 1; i < ops.length; i++) if (!(ops[i].seq > ops[i - 1].seq)) throw new Error(`The copy is out of order at entry ${ops[i].seq}`);
  if (ops.length && ops[ops.length - 1].seq > manifest.lastSeq) throw new Error('The copy holds more than it says');
  return { manifest, ops, recovery: readJSON(join(dir, 'recovery.json'), []) };
}

async function call(url, token, init = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  } catch (err) {
    throw new Error(`Can't reach ${new URL(url).origin} (${err.cause?.code ?? err.message})`);
  }
  if (res.status === 401) throw new Error('The hub turned the key away. Make a new one in Settings → Your data → Off-site copy.');
  if (!res.ok) throw new Error(`The hub answered ${res.status} to ${new URL(url).pathname}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Add to the copy in `dir` what the hub has had since the last time. */
export async function pull(dir, { url, household, token }) {
  const base = `${url.replace(/\/$/, '')}/api/h/${household}`;
  mkdirSync(join(dir, 'ops'), { recursive: true });
  let manifest = readJSON(join(dir, 'manifest.json'), null);
  if (manifest && manifest.householdId !== household) throw new Error('This copy is of another household');
  let count = manifest?.count ?? 0;
  let after = manifest?.lastSeq ?? 0;
  if (manifest && readOps(dir).length !== count) throw new Error('The copy on disk is not whole: run `check`');
  let added = 0;
  let last;
  for (;;) {
    const page = await call(`${base}/export?after=${after}`, token);
    if (manifest && page.epoch !== manifest.epoch) {
      // Not the log this copy was taken from (the hub was set up again, or put back from a copy).
      // The old copy is kept as it is, beside a new one taken from the start.
      const aside = join(dir, `before-${new Date().toISOString().slice(0, 10)}-${manifest.epoch}`);
      mkdirSync(aside, { recursive: true });
      for (const f of ['ops', 'manifest.json', 'recovery.json']) if (existsSync(join(dir, f))) renameSync(join(dir, f), join(aside, f));
      mkdirSync(join(dir, 'ops'), { recursive: true });
      console.log(`The hub's log is a new one. The copy so far is kept in ${aside}.`);
      manifest = null;
      count = 0;
      after = 0;
      added = 0;
      continue;
    }
    if (page.seq < after) throw new Error(`The hub holds less (${page.seq} entries) than this copy (${after}). The copy was left as it is.`);
    for (const op of page.ops) {
      if (!(op.seq > after)) throw new Error(`The hub sent entry ${op.seq} after ${after}`);
      appendFileSync(join(dir, 'ops', chunkName(Math.floor(count / CHUNK))), `${JSON.stringify(op)}\n`);
      after = op.seq;
      count++;
      added++;
    }
    last = page;
    if (!page.more) break;
  }
  // Our recovery copies, as the hub has them now (a replaced code's copy goes). A hub that names
  // none (it hasn't been told of them yet) doesn't take away the ones already here.
  if (last.recovery?.length) writeJSON(join(dir, 'recovery.json'), last.recovery);
  manifest = { app: 'gila-hub-copy', v: 1, householdId: household, epoch: last.epoch, auth: last.auth, lastSeq: after, count, pulledAt: new Date().toISOString() };
  writeJSON(join(dir, 'manifest.json'), manifest);
  return { added, count, recovery: readJSON(join(dir, 'recovery.json'), []).length };
}

/** Put the copy in `dir` into the hub at `url`, which must hold nothing for this household yet. */
export async function restore(dir, url) {
  const { manifest, ops, recovery } = readCopy(dir);
  if (!manifest.auth) throw new Error('This copy lacks what lets your devices in. Pull it again from the hub it came from.');
  const base = `${url.replace(/\/$/, '')}/api/h/${manifest.householdId}/import`;
  const token = randomBytes(32).toString('base64url');
  const post = (body) => call(base, token, { method: 'POST', body: JSON.stringify(body) });
  try {
    await post({ step: 'begin' });
  } catch (err) {
    throw new Error(/ 409 /.test(err.message) ? 'That hub is already in use by this household. A copy only goes into an empty one.' : err.message);
  }
  let batch = [];
  let bytes = 0;
  const send = async () => {
    if (batch.length) await post({ step: 'ops', ops: batch });
    batch = [];
    bytes = 0;
  };
  for (const op of ops) {
    batch.push(op);
    bytes += op.c.length;
    if (bytes > BATCH_BYTES || batch.length >= 500) await send();
  }
  await send();
  const done = await post({ step: 'end', auth: manifest.auth, count: ops.length, recovery });
  return { ops: done.ops, recovery: recovery.length };
}

// ---------------------------------------------------------------- from the command line

async function main() {
  const [cmd, dir, url] = process.argv.slice(2);
  if (cmd === 'pull' && dir) {
    const env = { url: process.env.GILA_HUB_URL, household: process.env.GILA_HOUSEHOLD_ID, token: process.env.GILA_BACKUP_TOKEN };
    for (const [k, name] of [['url', 'GILA_HUB_URL'], ['household', 'GILA_HOUSEHOLD_ID'], ['token', 'GILA_BACKUP_TOKEN']]) if (!env[k]) fail(`${name} is not set`);
    const r = await pull(dir, env);
    readCopy(dir);
    console.log(`✓ ${r.added} new, ${r.count} in all, ${r.recovery} recovery ${r.recovery === 1 ? 'copy' : 'copies'}`);
    if (!r.recovery) console.log('  No recovery copy yet: make a recovery code in the app (each of you), or this copy can never be opened.');
  } else if (cmd === 'check' && dir) {
    const c = readCopy(dir);
    console.log(`✓ whole: ${c.ops.length} entries up to ${c.manifest.pulledAt}, ${c.recovery.length} recovery ${c.recovery.length === 1 ? 'copy' : 'copies'}`);
  } else if (cmd === 'restore' && dir && url) {
    const r = await restore(dir, url);
    console.log(`✓ ${r.ops} entries and ${r.recovery} recovery ${r.recovery === 1 ? 'copy' : 'copies'} are in ${url}`);
    console.log('  Open it on a new device, install it, and choose "Recover my account".');
  } else {
    console.log('usage: backup.mjs pull <dir> | check <dir> | restore <dir> <url>');
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main().catch((err) => fail(err.message));
