import { deriveRecoverySecrets, openJSON } from './crypto';
import { Hub } from './hub';
import { isValidRecoveryCode, normalizeInviteCode } from './ids';
import type { Scope } from './model';
import { applySealed, scratchStore, type SealedOp } from './replay';
import type { InvitePayload } from './session';

/**
 * An off-site copy opened with no hub at all: the copy's files and one person's recovery code are
 * enough. What comes out is that person's backup file (the same one Settings downloads): readable
 * as it is, and something any Gila Hub can restore. Run by scripts/backup-open.mjs.
 */

export interface Copy {
  householdId: string;
  ops: SealedOp[];
  recovery: Array<{ rid: string; blob: string }>;
}

export class OpenError extends Error {}

export async function openCopy(copy: Copy, rawCode: string, now = Date.now()) {
  const code = normalizeInviteCode(rawCode);
  if (!isValidRecoveryCode(code)) throw new OpenError('A recovery code is 20 letters and numbers, in four groups of five.');
  const { recoveryId, key } = await deriveRecoverySecrets(code);
  const kept = copy.recovery.find((r) => r.rid === recoveryId);
  if (!kept) throw new OpenError('This copy has nothing kept under that code. Check it, or it was replaced by a newer one before the copy was taken.');
  let mine: InvitePayload;
  try {
    mine = await openJSON<InvitePayload>(key, kept.blob, 'gila-hub/recovery');
  } catch {
    throw new OpenError('That code doesn’t open what’s kept under it.');
  }
  if (mine.householdId !== copy.householdId || !mine.memberId || !mine.personalKey) throw new OpenError('That code is for another household.');
  const me = `p:${mine.memberId}` as Scope;
  const store = await scratchStore(['h', me]);
  let read = 0;
  for (let i = 0; i < copy.ops.length; i += 500) read += await applySealed(store, copy.ops.slice(i, i + 500), { h: mine.householdKey, [me]: mine.personalKey }, copy.householdId);
  return {
    read,
    file: { app: 'gila-hub', v: 2, me: mine.memberId, exportedAt: new Date(now).toISOString(), data: new Hub(store, mine.memberId).exportBackup() },
  };
}
