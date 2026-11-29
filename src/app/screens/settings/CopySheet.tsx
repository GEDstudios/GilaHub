import { useState } from 'react';
import { OptRow } from '../../components/pickers';
import { useRt } from '../../context';
import { newKeyMaterial } from '../../../core/crypto';
import { api } from '../../../core/session';
import { copySub, type CopyState } from '../../settingsCopy';
import { Sheet, useOverlays } from '../../ui/overlays';
import { Button, Choices } from '../../ui/primitives';
import { G } from '../../ui/glyphs';

/** What the hub knows of the off-site copy, or null when it can't be asked. */
export async function copyState(rt: ReturnType<typeof useRt>): Promise<CopyState | null> {
  if (!rt.relay) return null;
  try {
    return await api<CopyState>(rt.session, 'backup');
  } catch {
    return null;
  }
}

/**
 * The off-site copy: every night, somewhere that isn't the hub (a private repository of ours)
 * takes everything the hub holds, still sealed, with a key that can read the sealed log and do
 * nothing else. Made here, shown once; the three values go into that repository's secrets
 * (docs/08-BACKUP.md). If the hub is ever lost, the copy and a recovery code bring it all back.
 */
export function CopySheet({ state, onClose, onChange }: { state: CopyState | null; onClose: () => void; onChange: (s: CopyState | null) => void }) {
  const rt = useRt();
  const { toast } = useOverlays();
  const [now, setNow] = useState(state);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = async (next: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await api(rt.session, 'backup', { method: 'POST', body: JSON.stringify({ token: next }) });
      const s = await copyState(rt);
      setNow(s);
      onChange(s);
      setToken(next);
    } catch {
      setError(rt.relay ? 'Couldn’t reach your hub. Try again in a moment.' : 'This needs your hub online.');
    }
    setBusy(false);
  };
  const copy = (what: string, text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => toast(`${what} copied`),
      () => toast('Couldn’t copy. Select it and copy by hand.'),
    );
  const value = (name: string, text: string) => <OptRow key={name} icon={G.copy} title={<span dir="ltr">{name}</span>} sub={<span dir="ltr" className="copy__value num">{text}</span>} onClick={() => copy(name, text)} />;

  return (
    <Sheet onClose={onClose} title="Off-site copy">
      <p className="sheet__lede">
        Every night, a private place of yours outside the hub takes a copy of everything, still locked. If the hub is ever lost, that copy and your recovery codes bring it all back.
      </p>
      {error ? <p className="onboard__error">{error}</p> : null}
      {now?.on ? (
        <>
          <p className="hint">{copySub(now)}</p>
          <div className="group">
            {value('GILA_HUB_URL', rt.session.apiBase || location.origin)}
            {value('GILA_HOUSEHOLD_ID', rt.session.householdId)}
            {token ? value('GILA_BACKUP_TOKEN', token) : null}
          </div>
          <p className="hint">
            {token
              ? 'These three go into your backup repository’s secrets (the steps are in docs/08-BACKUP.md). The key is shown only now. It can read the locked copy and nothing else.'
              : 'The key was shown when you made it. Lost it? Make a new one: the old one stops working.'}
          </p>
          <Choices
            choices={[
              ...(token ? [{ label: 'Done', run: onClose }] : []),
              { label: 'Make a new key', quiet: true, disabled: busy, run: () => void set(newKeyMaterial()) },
              { label: 'Turn it off', quiet: true, disabled: busy, run: () => void set(null) },
            ]}
          />
        </>
      ) : (
        <Button block icon={G.copyAway} disabled={busy || !rt.relay} onClick={() => void set(newKeyMaterial())}>
          {busy ? 'Making its key…' : rt.relay ? 'Turn it on' : 'This needs your hub'}
        </Button>
      )}
    </Sheet>
  );
}
