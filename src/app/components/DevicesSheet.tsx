import { useEffect, useState } from 'react';
import { relativeAgo } from '../../core/dates';
import { storeAt } from '../../core/replay';
import { api } from '../../core/session';
import { openLabel } from '../../core/sync';
import { useHub, useRt } from '../context';
import { G } from '../ui/glyphs';
import { Sheet, useOverlays } from '../ui/overlays';
import { Button, Choices, IconButton } from '../ui/primitives';

interface Row {
  dev: string;
  name: string;
  last: number;
  claude: boolean;
  /** Paired with a read-only code: it looks and changes nothing. */
  readOnly: boolean;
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
        const out = await Promise.all(
          mine.map(async (d) => {
            const label = await openLabel(rt.session.householdKey, rt.session.householdId, d.label);
            return { dev: d.dev, last: d.last, name: label?.name ?? 'A device', claude: label?.kind === 'claude', readOnly: !!label?.readOnly };
          }),
        );
        if (live) setRows(out.sort((a, b) => b.last - a.last));
      })
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [rt.session, hub.meId]);

  // Taking back Claude's changes from one of its runs on (that run and every one after it): the
  // log is read up to just before it (online only).
  const [undoing, setUndoing] = useState<string | null>(null);
  const takeBack = async (r: Row, from: number) => {
    const run = hub.runSince([r.dev], from);
    if (!run) return;
    setUndoing(`${r.dev}@${from}`);
    try {
      const past = await storeAt(rt.session, run.from - 1);
      const { n, undo } = hub.revertRun(past, run, [r.dev]);
      toast(n ? `Took back Claude’s ${n === 1 ? 'change' : `${n} changes`}` : 'Nothing of Claude’s left to take back', n ? { undo } : {});
    } catch {
      toast('Couldn’t reach your hub. Try again when you’re online.');
    } finally {
      setUndoing(null);
    }
  };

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
            // Claude's: its last few runs of changes (a run ends at a pause of half an hour), each
            // with a way to take it back, and with it everything Claude did after it.
            const runs = r.claude ? hub.runs([r.dev]).filter((x) => x.names.length).slice(0, 3) : [];
            return (
              <li key={r.dev} className="devices__row">
                <span className="devices__line">
                  <span className="devices__name" dir="auto">
                    {r.name}
                  </span>
                  <span className="devices__meta">
                    {r.readOnly ? 'Read only · ' : ''}
                    {here ? 'This one' : relativeAgo(r.last)}
                  </span>
                  {here ? null : <IconButton small icon={G.close} label={`Remove ${r.name}`} onClick={() => remove(r)} />}
                </span>
                {runs.map((run, i) => {
                  const n = run.names.length;
                  const busy = undoing === `${r.dev}@${run.from}`;
                  return (
                    <span key={run.from} className="devices__line devices__run">
                      <span className="devices__meta" dir="auto">
                        {i === 0 ? 'Last changed' : 'Before that'} {n === 1 ? `“${run.names[0].name}”` : `${n} things`} · {relativeAgo(run.to)}
                      </span>
                      <Button quiet small disabled={!!undoing} onClick={() => void takeBack(r, run.from)}>
                        {busy ? 'Taking back…' : i === 0 ? 'Undo them' : 'Undo from here'}
                      </Button>
                    </span>
                  );
                })}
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
