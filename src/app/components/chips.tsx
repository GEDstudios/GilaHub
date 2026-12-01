import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';

/**
 * One soft chip of the inline editor. With `open` it has a panel that opens under the row (whoever
 * holds `open` makes it a layer: ui/layers.ts `usePanel`); with
 * `pressed` it is an on/off chip with no panel (Urgent, Pin to the bar). `ghost` = a dashed invitation
 * (e.g. while on my own). `lead` replaces the icon (a folder's bullet).
 */
export function EChip({
  label,
  icon,
  lead,
  set,
  open,
  pressed,
  onToggle,
  ghost,
  tone,
  style,
}: {
  label: ReactNode;
  icon?: IconName;
  lead?: ReactNode;
  set: boolean;
  /** An extra class (a chip with a look of its own, like who sees it). */
  tone?: string;
  style?: CSSProperties;
  /** Its panel is open (leave it out for a chip with no panel). */
  open?: boolean;
  /** An on/off chip: whether it's on. */
  pressed?: boolean;
  onToggle: () => void;
  ghost?: boolean;
}) {
  return (
    <button
      type="button"
      className={`echip ${set ? 'is-set' : ''} ${open ? 'is-open' : ''} ${ghost ? 'echip--ghost' : ''} ${tone ?? ''}`}
      style={style}
      onClick={onToggle}
      aria-expanded={open}
      aria-pressed={pressed}
    >
      {lead ?? (icon ? <Icon name={icon} className="icon--sm" /> : null)}
      <span dir="auto">{label}</span>
    </button>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return <div className="panel">{children}</div>;
}

/** A part of a panel (a row's choices, under a hairline). */
export function PanelPart({ children }: { children: ReactNode }) {
  return <div className="panel__part">{children}</div>;
}

/** One choice of several, as pills. `children` end the row (a field for a value of my own). */
export function Options<T extends string>({
  value,
  options,
  onPick,
  children,
}: {
  value: T | null;
  options: Array<{ value: T; label: ReactNode; icon?: IconName }>;
  onPick: (v: T) => void;
  children?: ReactNode;
}) {
  return (
    <div className="options" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={`option ${o.value === value ? 'is-on' : ''}`} onClick={() => onPick(o.value)}>
          {o.icon ? <Icon name={o.icon} className="icon--sm" /> : null}
          {o.label}
        </button>
      ))}
      {children}
    </div>
  );
}
