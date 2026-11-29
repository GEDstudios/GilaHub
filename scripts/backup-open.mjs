// Open an off-site copy without any hub: the copy and a recovery code are enough.
//
//   node scripts/backup-open.mjs <copy dir> [out.json]
//
// It asks for the recovery code (never pass it on the command line: shells remember those) and
// writes that person's backup file: readable as it is, and what "Restore from a backup" takes.
// Needs `npm install` first: it runs the app's own code (src/core/offline.ts). See docs/08-BACKUP.md.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readCopy } from './backup.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The app's own opener, built on the spot. */
export async function opener() {
  const out = await build({ entryPoints: [resolve(root, 'src/core/offline.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

async function main() {
  const [dir, outPath] = process.argv.slice(2);
  if (!dir) {
    console.log('usage: backup-open.mjs <copy dir> [out.json]');
    process.exit(2);
  }
  const { manifest, ops, recovery } = readCopy(dir);
  let code = process.env.GILA_RECOVERY_CODE;
  if (!code) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    code = await rl.question('Recovery code: ');
    rl.close();
  }
  const { openCopy } = await opener();
  const { read, file } = await openCopy({ householdId: manifest.householdId, ops, recovery }, code);
  const to = outPath ?? `gila-hub-backup-${manifest.pulledAt.slice(0, 10)}.json`;
  writeFileSync(to, JSON.stringify(file, null, 2));
  const n = (t) => file.data[t]?.length ?? 0;
  console.log(`✓ ${to}: ${n('item')} tasks in ${n('list')} folders, ${n('note')} notes, ${n('photo')} photos`);
  if (read < ops.length) console.log(`  Opened ${read} of ${ops.length} entries: the rest are your person's alone, and open with their code.`);
  console.log('  It is not sealed any more: keep it somewhere safe.');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href)
  main().catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
