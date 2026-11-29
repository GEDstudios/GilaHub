import { useState } from 'react';
import { useHub, useRt } from '../../context';
import type { RewindPlan } from '../../../core/hub';
import { storeAt } from '../../../core/replay';
import type { Store } from '../../../core/store';
import { told } from '../../activity';
import { countWords, someNames } from '../../settingsCopy';
import { Sheet, useOverlays } from '../../ui/overlays';
import { Button, Choices } from '../../ui/primitives';
import { G } from '../../ui/glyphs';

/** A moment as a date-and-time field holds it (this device's own time). */
const fieldTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const said = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Go back in time: pick a moment, see what has gone or changed since, and put it back. The hub
 * never rewrites what it was sent, so the past is all still there (core/replay.ts reads it back);
 * this is for the day a slip, or a bug, takes things away on every device at once.
 */
export function RewindSheet({ onClose }: { onClose: () => void }) {
  const rt = useRt();
  const hub = useHub();
  const { toast } = useOverlays();
  const first = hub.members()[0]?.createdAt;
  const [when, setWhen] = useState(() => fieldTime(Date.now() - 86_400_000));
  const [read, setRead] = useState<number | null>(null);
  const [found, setFound] = useState<{ at: number; past: Store; plan: RewindPlan } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const at = new Date(when).getTime();

  const look = async () => {
    setError(null);
    setFound(null);
    setRead(0);
    try {
      const past = await storeAt(rt.session, at, setRead);
      setFound({ at, past, plan: hub.rewindPlan(past) });
    } catch {
      setError(rt.relay ? 'Couldn’t reach your hub. Try again in a moment.' : 'This needs your hub online (it keeps the history).');
    }
    setRead(null);
  };

  const go = (what: 'gone' | 'all') => {
    if (!found) return;
    const { n, undo } = hub.rewind(found.past, what);
    // Things put back are not things I just added or did: my person isn't told so (activity.ts).
    const hush = () => {
      for (const e of [...found.plan.gone, ...found.plan.changed]) if (e.t === 'item') told(hub, e.id);
    };
    hush();
    onClose();
    toast(
      n ? `${n} ${n === 1 ? 'thing is' : 'things are'} back as on ${said(found.at)}` : 'Nothing to put back',
      n
        ? {
            undo: () => {
              undo();
              hush();
            },
          }
        : undefined,
    );
  };

  const plan = found?.plan;
  return (
    <Sheet onClose={onClose} title="Go back in time">
      <p className="sheet__lede">Pick a moment before things went wrong. You’ll see what has gone or changed since, and choose what comes back. What you’ve added since stays.</p>
      <input
        className="field"
        type="datetime-local"
        aria-label="Go back to"
        value={when}
        min={first ? fieldTime(first) : undefined}
        max={fieldTime(Date.now())}
        onChange={(e) => {
          setWhen(e.target.value);
          setFound(null);
        }}
      />
      {error ? <p className="onboard__error">{error}</p> : null}
      {plan && found ? (
        plan.gone.length + plan.changed.length === 0 ? (
          <p className="hint">Everything you had on {said(found.at)} is still here, unchanged.</p>
        ) : (
          <>
            {plan.gone.length ? (
              <p className="hint" dir="auto">
                <strong>Gone since: {countWords(plan.gone)}.</strong> {someNames(plan.gone)}
              </p>
            ) : null}
            {plan.changed.length ? (
              <p className="hint" dir="auto">
                <strong>Changed since: {countWords(plan.changed)}.</strong> {someNames(plan.changed)}
              </p>
            ) : null}
            <Choices
              choices={[
                ...(plan.gone.length ? [{ label: 'Bring back what’s gone', icon: G.undo, run: () => go('gone') }] : []),
                ...(plan.changed.length ? [{ label: 'Put it all back as it was', icon: G.rewind, quiet: plan.gone.length > 0, run: () => go('all') }] : []),
              ]}
            />
          </>
        )
      ) : (
        <Button block icon={G.rewind} disabled={read !== null || !Number.isFinite(at)} onClick={() => void look()}>
          {read === null ? 'See what’s different' : read ? `Reading your history… ${read.toLocaleString()}` : 'Reading your history…'}
        </Button>
      )}
    </Sheet>
  );
}
