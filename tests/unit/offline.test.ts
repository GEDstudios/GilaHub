import { describe, expect, it } from 'vitest';
import { deriveRecoverySecrets, newKeyMaterial, sealJSON } from '../../src/core/crypto';
import { newRecoveryCode } from '../../src/core/ids';
import { openCopy, OpenError, type Copy } from '../../src/core/offline';
import type { SealedOp } from '../../src/core/replay';
import type { InvitePayload } from '../../src/core/session';
import { couple, listNamed, sync } from './_helpers';

/** An off-site copy as the nightly job leaves it: the sealed log, and each person's keys sealed with their code. */
async function copyOfAHome() {
  const HH = 'house';
  const keys: Record<string, string> = { h: newKeyMaterial(), 'p:guy': newKeyMaterial(), 'p:hila': newKeyMaterial() };
  const { guy, hila } = await couple({ lists: [{ name: 'Home' }] });
  const L = listNamed(guy, 'Home').id;
  guy.store.reseed();
  hila.store.reseed();
  guy.add(L, { title: 'Renew passports' });
  guy.add(L, { title: 'Ring', visibility: 'private' });
  hila.add(L, { title: 'Surprise party', visibility: 'private' });
  const ops: SealedOp[] = [];
  for (const h of [guy, hila]) for (const e of h.store.pendingOutbox()) ops.push({ seq: ops.length + 1, k: e.s, c: await sealJSON(keys[e.s], e.op, `${HH}|${e.s}`) });
  sync(guy, hila);
  const code = newRecoveryCode();
  const { recoveryId, key } = await deriveRecoverySecrets(code);
  const payload: InvitePayload = { v: 1, kind: 'device', householdId: HH, householdKey: keys.h, apiBase: '', from: 'guy', memberId: 'guy', personalKey: keys['p:guy'] };
  const copy: Copy = { householdId: HH, ops, recovery: [{ rid: recoveryId, blob: await sealJSON(key, payload, 'gila-hub/recovery') }] };
  return { copy, code };
}

describe('an off-site copy, opened with no hub', () => {
  it('a recovery code opens what that person could see: shared things and their own, never their person’s', async () => {
    const { copy, code } = await copyOfAHome();
    const { file, read } = await openCopy(copy, code);
    const titles = (file.data.item ?? []).map((i) => i.title);
    expect(titles).toContain('Renew passports');
    expect(titles).toContain('Ring');
    expect(titles).not.toContain('Surprise party');
    expect(read).toBeLessThan(copy.ops.length);
    // It is a backup file like any other: the app restores it as mine.
    expect(file).toMatchObject({ app: 'gila-hub', v: 2, me: 'guy' });
    expect((file.data.list ?? []).map((l) => l.name)).toContain('Home');
  });

  it('says so when the code is wrong, or not this copy’s', async () => {
    const { copy } = await copyOfAHome();
    await expect(openCopy(copy, 'nonsense')).rejects.toBeInstanceOf(OpenError);
    await expect(openCopy(copy, newRecoveryCode())).rejects.toThrow(/nothing kept under that code/);
  });
});
