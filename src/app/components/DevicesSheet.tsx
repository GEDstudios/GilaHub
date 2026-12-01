import { useEffect, useState } from 'react';
import { relativeAgo } from '../../core/dates';
import { api } from '../../core/session';
import { openLabel } from '../../core/sync';
import { useHub, useRt } from '../context';
import { G } from '../ui/glyphs';
import { Sheet, useOverlays } from '../ui/overlays';
import { Choices, IconButton } from '../ui/primitives';

interface Row {
  dev: string;
  name: string;
  last: number;
}

/**
 * My devices, as the relay knows them (each names itself, sealed, when it connects): when each was
 * last here, and a × to remove one. A removed device is turned away by the relay and forgets the
 * household the next time it connects. The toast's Undo keeps it: the relay hears only once the
 * toast has gone.
 */
export function DevicesSheet({ onAdd, onClose }: { onAdd: () => void; onClose: () => void }) {
  const rt = useRt();
  const hub = useHub();
  const { toast } = useOverlays();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    api<{ devices: Array<{ dev: string; member: string; label: string | null; last: number }> }>(rt.session, 'devices')
      .then(async ({ devices }) => {
        const mine = devices.filter((d) => d.member === hub.meId);
        const out = await Promise.all(mine.map(async (d) => ({ dev: d.dev, last: d.last, name: (await openLabel(rt.session.householdKey, rt.session.householdId, d.label)) ?? 'A device' })));
        if (live) setRows(out.sort((a, b) => b.last - a.last));
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [rt.session, hub.meId]);

  const remove = (r: Row) => {
    setRows((rs) => rs?.filter((x) => x.dev !== r.dev) ?? null);
    toast(`Removed ${r.name}`, {
      undo: () => setRows((rs) => (rs ? [...rs, r].sort((a, b) => b.last - a.last) : rs)),
      onExpire: () => void api(rt.session, 'unpair', { method: 'POST', body: JSON.stringify({ dev: r.dev }) }).catch(() => toast(`Couldn’t remove ${r.name}. Try again when you’re online.`)),
    });
  };

  return (
    <Sheet onClose={onClose} title="Your devices">
      {error ? (
        <p className="hint">Couldn’t reach your hub. Check your connection.</p>
      ) : !rows ? (
        <p className="hint">Looking…</p>
      ) : (
        <ul className="devices">
          {rows.map((r) => {
            const here = r.dev === rt.session.deviceId;
            return (
              <li key={r.dev} className="devices__row">
                <span className="devices__name" dir="auto">
                  {r.name}
                </span>
                <span className="devices__meta">{here ? 'This one' : relativeAgo(r.last)}</span>
                {here ? null : <IconButton small icon={G.close} label={`Remove ${r.name}`} onClick={() => remove(r)} />}
              </li>
            );
          })}
        </ul>
      )}
      <p className="hint">A removed device forgets everything here the next time it goes online.</p>
      <Choices choices={[{ label: 'Add a device', icon: G.add, run: onAdd }]} />
    </Sheet>
  );
}
