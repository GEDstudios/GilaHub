import { useState } from 'react';
import { fromDateStr, today as todayStr, weekday, weekdayName } from '../../core/dates';
import type { RepeatRule, RepeatUnit } from '../../core/model';
import { ordinalDay } from '../../smart/recurrence';
import { againText } from '../labels';
import { weekStart } from '../prefs';
import { usePrefs } from '../usePrefs';
import { Stepper } from '../ui/primitives';
import { SwitchRow } from './pickers';
import { Options, Panel, PanelPart } from './chips';

const SIMPLE: Array<{ key: string; label: string; every: number; unit: RepeatUnit }> = [
  { key: 'd1', label: 'Every day', every: 1, unit: 'day' },
  { key: 'w1', label: 'Every week', every: 1, unit: 'week' },
  { key: 'm1', label: 'Every month', every: 1, unit: 'month' },
];

export function RepeatPanel({
  rule,
  onChange,
  defaultFrom,
  bare,
}: {
  rule: RepeatRule | null;
  onChange: (r: RepeatRule | null) => void;
  defaultFrom: 'done' | 'schedule';
  /** Inside another panel (the date's, the notification's): no card of its own. */
  bare?: boolean;
}) {
  const Wrap = bare ? PanelPart : Panel;
  const prefs = usePrefs();
  const ws = weekStart(prefs);
  const from = rule?.type === 'interval' ? rule.from : defaultFrom;
  const simpleKey = rule?.type === 'interval' ? SIMPLE.find((s) => s.every === rule.every && s.unit === rule.unit)?.key : undefined;
  const [mode, setMode] = useState<'simple' | 'custom' | 'days' | 'month'>(
    rule?.type === 'weekdays' ? 'days' : rule?.type === 'monthdays' ? 'month' : rule && !simpleKey ? 'custom' : 'simple',
  );
  const key = !rule ? 'never' : mode === 'days' ? 'days' : mode === 'month' ? 'month' : mode === 'custom' ? 'custom' : (simpleKey ?? 'custom');
  const every = rule?.type === 'interval' ? rule.every : 3;
  const unit = rule?.type === 'interval' ? rule.unit : 'day';
  const days = rule?.type === 'weekdays' ? rule.days : [weekday(todayStr())];
  const monthDays = rule?.type === 'monthdays' ? rule.days : [fromDateStr(todayStr()).getDate()];
  const order = [...Array(7).keys()].map((i) => (i + ws) % 7);

  return (
    <Wrap>
      <Options
        value={key}
        options={[
          { value: 'never', label: 'Never' },
          ...SIMPLE.map((s) => ({ value: s.key, label: s.label })),
          { value: 'days', label: 'On set days' },
          { value: 'month', label: 'Days of the month' },
          { value: 'custom', label: 'Custom' },
        ]}
        onPick={(k) => {
          if (k === 'never') {
            setMode('simple');
            onChange(null);
          } else if (k === 'days') {
            setMode('days');
            onChange({ type: 'weekdays', days });
          } else if (k === 'month') {
            setMode('month');
            onChange({ type: 'monthdays', days: monthDays });
          } else if (k === 'custom') {
            setMode('custom');
            onChange({ type: 'interval', every, unit, from });
          } else {
            const s = SIMPLE.find((x) => x.key === k)!;
            setMode('simple');
            onChange({ type: 'interval', every: s.every, unit: s.unit, from });
          }
        }}
      />
      {mode === 'custom' && rule?.type === 'interval' ? (
        <div className="panel__row">
          <Stepper label="Every" value={rule.every} min={1} max={365} format={(v) => `Every ${v}`} onChange={(v) => onChange({ ...rule, every: v ?? 1 })} />
          <Options
            value={rule.unit}
            options={(['day', 'week', 'month'] as const).map((u) => ({ value: u, label: rule.every === 1 ? u : `${u}s` }))}
            onPick={(u) => onChange({ ...rule, unit: u as RepeatUnit })}
          />
        </div>
      ) : null}
      {mode === 'days' && rule?.type === 'weekdays' ? (
        <div className="weekdays">
          {order.map((d) => {
            const on = rule.days.includes(d);
            return (
              <button
                key={d}
                type="button"
                className={`weekday ${on ? 'is-on' : ''}`}
                aria-pressed={on}
                aria-label={weekdayName(d)}
                onClick={() => {
                  const next = on ? rule.days.filter((x) => x !== d) : [...rule.days, d];
                  if (next.length) onChange({ type: 'weekdays', days: next.sort() });
                }}
              >
                {weekdayName(d).slice(0, 2)}
              </button>
            );
          })}
        </div>
      ) : null}
      {mode === 'month' && rule?.type === 'monthdays' ? (
        <div className="monthdays" role="group" aria-label="Days of the month">
          {[...Array(31).keys()].map((i) => i + 1).concat(-1).map((d) => {
            const on = rule.days.includes(d);
            return (
              <button
                key={d}
                type="button"
                className={`monthday ${on ? 'is-on' : ''} ${d === -1 ? 'monthday--last' : ''}`}
                aria-pressed={on}
                aria-label={d === -1 ? 'Last day of the month' : ordinalDay(d)}
                onClick={() => {
                  const next = on ? rule.days.filter((x) => x !== d) : [...rule.days, d];
                  if (next.length) onChange({ type: 'monthdays', days: next.sort((a, b) => a - b) });
                }}
              >
                {d === -1 ? 'Last' : d}
              </button>
            );
          })}
        </div>
      ) : null}
      {rule?.type === 'interval' ? (
        <SwitchRow panel title="Count from when it’s done" on={rule.from === 'done'} onChange={(v) => onChange({ ...rule, from: v ? 'done' : 'schedule' })} />
      ) : null}
    </Wrap>
  );
}


type AgainUnit = 'min' | 'hour' | 'day';
/** Each unit: where its count starts when picked, its smallest, its largest, and one tap's worth. */
const AGAIN: Record<AgainUnit, { start: number; min: number; max: number; step: number; one: string; many: string }> = {
  min: { start: 15, min: 5, max: 55, step: 5, one: 'min', many: 'min' },
  hour: { start: 2, min: 1, max: 23, step: 1, one: 'hour', many: 'hours' },
  day: { start: 2, min: 1, max: 30, step: 1, one: 'day', many: 'days' },
};

/** A rhythm as a count and a unit; null for none, or one set before there were only these (set days, weeks, months). */
function againParts(r: RepeatRule | null): { n: number; unit: AgainUnit } | null {
  if (r?.type !== 'interval') return null;
  if (r.mins) return r.mins % 60 ? { n: r.mins, unit: 'min' } : { n: r.mins / 60, unit: 'hour' };
  return r.unit === 'day' ? { n: r.every, unit: 'day' } : null;
}

const againRule = (n: number, unit: AgainUnit): RepeatRule =>
  unit === 'day' ? { type: 'interval', every: n, unit: 'day', from: 'schedule' } : { type: 'interval', every: 1, unit: 'day', from: 'schedule', mins: unit === 'hour' ? n * 60 : n };

/**
 * Notify again until it's done: just once, every hour, every day, or every so many minutes,
 * hours or days.
 */
export function AgainPanel({ rule, onChange, bare }: { rule: RepeatRule | null; onChange: (r: RepeatRule | null) => void; bare?: boolean }) {
  const Wrap = bare ? PanelPart : Panel;
  const parts = againParts(rule);
  const preset = parts?.n === 1 && parts.unit !== 'min' ? parts.unit : null;
  const [custom, setCustom] = useState(!!parts && !preset);
  const key = !rule ? 'once' : !parts ? 'old' : custom || !preset ? 'custom' : preset;
  return (
    <Wrap>
      <Options
        value={key}
        options={[
          { value: 'once', label: 'Just once' },
          { value: 'hour', label: 'Every hour' },
          { value: 'day', label: 'Every day' },
          // One set before (on set days, every week): it stays as it is until another is picked.
          ...(rule && !parts ? [{ value: 'old', label: againText(rule) }] : []),
          { value: 'custom', label: 'Custom' },
        ]}
        onPick={(k) => {
          if (k === 'old') return;
          setCustom(k === 'custom');
          if (k === 'once') onChange(null);
          else if (k === 'custom') onChange(parts ? rule : againRule(30, 'min'));
          else onChange(againRule(1, k as AgainUnit));
        }}
      />
      {key === 'custom' && parts ? (
        <div className="panel__row">
          <Stepper
            label="Every"
            value={parts.n}
            min={AGAIN[parts.unit].min}
            max={AGAIN[parts.unit].max}
            step={AGAIN[parts.unit].step}
            format={(v) => `Every ${v}`}
            onChange={(v) => onChange(againRule(v ?? AGAIN[parts.unit].min, parts.unit))}
          />
          <Options
            value={parts.unit}
            options={(Object.keys(AGAIN) as AgainUnit[]).map((u) => ({ value: u, label: parts.unit === u && parts.n === 1 ? AGAIN[u].one : AGAIN[u].many }))}
            onPick={(u) => onChange(againRule(AGAIN[u as AgainUnit].start, u as AgainUnit))}
          />
        </div>
      ) : null}
    </Wrap>
  );
}
