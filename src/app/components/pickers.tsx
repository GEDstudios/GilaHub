import { useEffect, useRef, type ReactNode } from 'react';
import { LINE_COLORS, THING_COLORS, type LineColor, type ThingColor } from '../../core/model';
import { isHex, readable } from '../../core/color';
import { getPrefs, setPrefs } from '../prefs';
import { usePrefs } from '../usePrefs';
import { replay } from '../ui/flip';
import { haptic } from '../ui/haptics';
import { Sheet } from '../ui/overlays';
import { Icon, type IconName } from '../ui/Icon';
import { lineVars, Switch } from '../ui/primitives';
import { G } from '../ui/glyphs';

/**
 * A quiet row inside a grouped card (settings, lists to pick from). `chev`: it opens something.
 * `danger`: it deletes or removes; it goes last in its group and is red.
 */
export function OptRow({
  icon,
  title,
  sub,
  value,
  onClick,
  trail,
  chev,
  danger,
}: {
  icon?: IconName;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  onClick?: () => void;
  trail?: ReactNode;
  chev?: boolean;
  danger?: boolean;
}) {
  const body = (
    <>
      {icon ? <Icon name={icon} className="optrow__icon" /> : null}
      <span className="optrow__text">
        <span dir="auto">{title}</span>
        {sub ? (
          <span className="optrow__sub" dir="auto">
            {sub}
          </span>
        ) : null}
      </span>
      {value !== undefined ? <span className="optrow__value">{value}</span> : null}
      {trail}
      {chev ? <Icon name={G.go} className="optrow__chev" /> : null}
    </>
  );
  return onClick ? (
    <button type="button" className={`optrow optrow--tap ${danger ? 'optrow--danger' : ''}`} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={`optrow ${danger ? 'optrow--danger' : ''}`}>{body}</div>
  );
}

/** How many colours of my own making are kept: one row of them. */
const OWN_COLORS = 6;

/** A colour, in words: the palette's by their names ("pale lemon"), one of our own making as that. */
export const colorName = (c: ThingColor): string => (isHex(c) ? 'your own' : c.replace('-', ' '));

/**
 * The slot for a colour of our own making: the device's own colour picker behind a small wheel
 * of the six. It answers once, when the picker is done with (its `change`; React's onChange would
 * hear every step of a finger across it, and each would be written and synced).
 */
function OwnColor({ start, onPick }: { start: string | undefined; onPick: (hex: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const done = () => pick.current(el.value);
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return (
    <label className="swatch swatch--own" title="A color of your own">
      <Icon name={G.add} />
      <input ref={field} type="color" defaultValue={start ?? '#ffd9a0'} aria-label="A color of your own" />
    </label>
  );
}

/**
 * A folder's colour (a task's or subtask's: TaskSwatches), six to a row: the six, the soft twin
 * of each right under it, then gray, white and a slot for one of our own making; and under them
 * the ones I made before, newest first, to use again. One of our own is lightened, if it has to
 * be, until ink reads on it (core/color.ts).
 */
export function ThingSwatches({ value, onChange }: { value: ThingColor; onChange: (c: ThingColor) => void }) {
  const kept = usePrefs().colors;
  // (The one it has now too, though it was made on my person's phone and isn't among mine.)
  const own = [...(isHex(value) && !kept.includes(value) ? [value] : []), ...kept].slice(0, OWN_COLORS);
  const made = (hex: string) => {
    const c = readable(hex);
    setPrefs({ colors: [c, ...getPrefs().colors.filter((x) => x !== c)].slice(0, OWN_COLORS) });
    onChange(c);
  };
  const dot = (c: ThingColor, label: string) => (
    <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={label} className={`swatch ${c === value ? 'is-on' : ''}`} style={lineVars(c)} onClick={() => onChange(c)} />
  );
  return (
    <div className="swatches swatches--big swatches--six" role="radiogroup" aria-label="Color">
      {THING_COLORS.map((c) => dot(c, colorName(c)))}
      <OwnColor start={own[0]} onPick={made} />
      {own.length ? <span className="swatches__own" aria-hidden="true" /> : null}
      {own.map((c) => dot(c as ThingColor, `Your own, ${c}`))}
    </div>
  );
}

/**
 * A task's or a subtask's colour: the same choice, where white is "none of its own" (its row
 * plain, its card its folder's), so it's what shows picked until one is, and picking it takes
 * the colour off.
 */
export function TaskSwatches({ value, onChange }: { value: ThingColor | null | undefined; onChange: (c: ThingColor | null) => void }) {
  return <ThingSwatches value={value ?? 'white'} onChange={(c) => onChange(c === 'white' ? null : c)} />;
}

/** One thing a "…" menu can do. It runs after the sheet closes. */
type Action = { icon: IconName; title: string; sub?: ReactNode; danger?: boolean; hidden?: boolean; run: () => void };

/**
 * A "…" menu: a sheet of actions, each one row; tapping one closes the sheet and does it.
 * `head`: something to pick from above the rows (a task's colour).
 */
export function ActionSheet({ title, actions, onClose, head }: { title: string; actions: Action[]; onClose: () => void; head?: ReactNode }) {
  return (
    <Sheet onClose={onClose} title={title}>
      {head ? <div className="sheet__pick">{head}</div> : null}
      <div className="group">
        {actions
          .filter((a) => !a.hidden)
          .map((a) => (
            <OptRow
              key={a.title}
              icon={a.icon}
              title={a.title}
              sub={a.sub}
              danger={a.danger}
              onClick={() => {
                onClose();
                a.run();
              }}
            />
          ))}
      </div>
    </Sheet>
  );
}

/**
 * A row that's on or off: a title (and a quieter line), a switch at the end. The whole row flips
 * it. `panel`: the quieter size, inside an editor's panel.
 */
export function SwitchRow({ icon, title, sub, on, onChange, label, panel }: { icon?: IconName; title: ReactNode; sub?: ReactNode; on: boolean; onChange: (on: boolean) => void; label?: string; panel?: boolean }) {
  return (
    <label className={`optrow optrow--switch ${panel ? 'optrow--panel' : ''}`}>
      {icon ? <Icon name={icon} className="optrow__icon" /> : null}
      <span className="optrow__text">
        <span dir="auto">{title}</span>
        {sub ? (
          <span className="optrow__sub" dir="auto">
            {sub}
          </span>
        ) : null}
      </span>
      <Switch on={on} onChange={onChange} label={label ?? (typeof title === 'string' ? title : '')} />
    </label>
  );
}

/**
 * A person's colour: the six, as round dots. A `taken` color (my person's) shows their initial
 * and can't be picked: a tap shakes it. (A folder's or a task's: ThingSwatches.)
 */
export function Swatches({ value, onChange, taken }: { value: LineColor; onChange: (c: LineColor) => void; taken?: Array<{ color: LineColor; name: string; initial: string }> }) {
  return (
    <div className="swatches swatches--big" role="radiogroup" aria-label="Color">
      {LINE_COLORS.map((c) => {
        const owner = c !== value ? taken?.find((t) => t.color === c) : undefined;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === value}
            aria-label={owner ? `${c}, ${owner.name}’s` : c}
            aria-disabled={owner ? true : undefined}
            className={`swatch ${c === value ? 'is-on' : ''} ${owner ? 'is-taken' : ''}`}
            style={lineVars(c)}
            onClick={(e) => {
              if (!owner) return onChange(c);
              haptic('warn');
              replay(e.currentTarget);
            }}
          >
            {owner ? <span aria-hidden="true">{owner.initial}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
