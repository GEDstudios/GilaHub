import { useMemo, useRef, type CSSProperties } from 'react';
import type { Hub } from '../../core/hub';
import type { List } from '../../core/model';
import { barTarget, getAim, setAim } from '../barEdit';
import { useHub } from '../context';
import { onRightClick, openFolderMenu } from '../menus';
import { navigate } from '../router';
import { AddDisc } from '../ui/edit';
import { replay } from '../ui/flip';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { useOverlays } from '../ui/overlays';
import { lineVars } from '../ui/primitives';
import { Glyph, showsGlyph } from '../ui/FolderMark';
import { useSortableItem, type Outside, type Point } from '../ui/Sortable';
import { dropMarks } from '../ui/dropMark';
import { HOLD, SLOP } from '../ui/tokens';
import { listVisLabel, VIS_ICON } from '../privacy';
import { MAX_PINS, pinAt, pinOptions, pinsOf, setPins, tabLabel, togglePin } from '../tabs';
import { pinDropped } from './pinDrop';
import { folderCount } from '../views';
import { hashOf } from '../../core/ids';
import { listKey } from '../../core/keys';
import { G } from '../ui/glyphs';

/** A small, stable tilt per folder, so the cards sit like real folders. */
const tilt = (id: string): number => [-2.2, -1.4, -0.6, 0.8, 1.5, 2.3][hashOf(id) % 6];

/** Where a folder is dropped to pin it: the bottom bar, or on a computer the top bar's places. */
const liveBar = () => {
  const bar = document.querySelector<HTMLElement>('.tabbar');
  if (bar && bar.getBoundingClientRect().width) return bar;
  return document.querySelector('.topnav__tabs');
};
const tabOf = (hub: Hub, key: string) => pinOptions(hub).find((o) => o.key === key);

/**
 * Arranging the bar, a folder tap is its pin: in goes just before Folders, out comes out. A
 * folder the Shopping or Chores tab already shows flashes that tab instead; a full bar shakes.
 */
function tapPin(hub: Hub, list: List) {
  const pins = pinsOf(hub);
  const key = listKey(list.id);
  if (!pins.includes(key) && pins.length >= MAX_PINS) {
    haptic('warn');
    return replay(liveBar(), 'is-refusing');
  }
  haptic('tick');
  togglePin(hub, key);
}

/**
 * Dropped on the bar: pinned where it landed. Outside the arranging mode a newcomer says so,
 * with Undo. Held still over the bar first, a folder goes inside the tab under the hand instead. For folder cards anywhere (the Folders page, the folders inside a folder) and the
 * bar tray's tokens.
 */
export function useBarDrop(arranging = false) {
  const hub = useHub();
  const { toast } = useOverlays();
  const arrangingRef = useRef(arranging);
  arrangingRef.current = arranging;
  return useMemo(() => {
    const place = (key: string, at: number | null, full: boolean) => {
      if (full) return toast('The bar is full');
      const before = pinsOf(hub);
      const was = before.includes(key);
      pinAt(hub, key, at ?? before.length);
      const name = tabOf(hub, key)?.label;
      if (!was && name && !arrangingRef.current) toast(`${name} is pinned to the bar`, { undo: () => setPins(hub, before) });
    };
    const common = { nav: liveBar, tabOf: (key: string) => tabOf(hub, key), pinned: () => pinsOf(hub), get: getAim, set: setAim, place };
    // A folder held still over the bar goes inside the tab under the hand instead.
    const inside = { label: (t: string) => tabLabel(hub, t), pin: (key: string, t: string) => pinDropped(hub, toast, t, key) };
    return { folders: barTarget({ ...common, keyOf: (id) => listKey(id), inside }), tokens: barTarget(common) };
  }, [hub, toast]);
}

/**
 * A folder in the hand, rested on another: it goes inside it, as a task's card goes under a card.
 * Held still (SLOP.hold) for HOLD.nest over where that folder sits at rest (the grid has slid it
 * aside to make room), the folder comes back under the hand with a gray box open in it, and the
 * one in the hand turns into a small chip. Moving on takes it back. Never inside itself or its own insides.
 * `over`: the folder it would go into now, for the lifted copy.
 */
export function useFolderNest(): { target: Outside; over: { current: string | undefined } } {
  const hub = useHub();
  const { toast } = useOverlays();
  const over = useRef<string | undefined>(undefined);
  return useMemo(() => {
    const mark = dropMarks();
    let lifted: string | null = null;
    let still: { id: string; x: number; y: number; t: number } | null = null;
    let held: { id: string; x: number; y: number } | null = null;
    const clear = () => {
      still = held = null;
      over.current = undefined;
      mark(null);
    };
    /** The folder whose place this is, read where it rests (not where the drag has slid it). */
    const restAt = (p: Point): string | undefined => {
      for (const el of document.querySelectorAll<HTMLElement>('.folderslot[data-id]')) {
        if (el.dataset.id === lifted || el.closest('.lift, .dragwrap, .dragout')) continue;
        const r = el.getBoundingClientRect();
        const t = getComputedStyle(el).transform;
        const m = t === 'none' ? null : new DOMMatrixReadOnly(t);
        const [dx, dy] = [m?.m41 ?? 0, m?.m42 ?? 0];
        if (p.x >= r.left - dx && p.x <= r.right - dx && p.y >= r.top - dy && p.y <= r.bottom - dy) return el.dataset.id;
      }
      return undefined;
    };
    const target: Outside = {
      hit: (p) => {
        if (held && Math.hypot(p.x - held.x, p.y - held.y) < 2 * SLOP.hold) return true;
        held = null;
        const id = restAt(p);
        if (!id || !lifted || hub.nestedLists(lifted).some((l) => l.id === id)) {
          still = null;
          return false;
        }
        const now = performance.now();
        if (!still || still.id !== id || Math.hypot(p.x - still.x, p.y - still.y) > SLOP.hold) {
          still = { id, x: p.x, y: p.y, t: now };
          return false;
        }
        if (now - still.t < HOLD.nest) return false;
        held = { id, x: p.x, y: p.y };
        still = null;
        haptic('select');
        return true;
      },
      aim: (p) => {
        const to = p ? held?.id : undefined;
        over.current = to;
        // A gray box opens in that folder's card, where this one will be (the card itself stays
        // as it is: the spot is what reads, as with a task's card).
        const card = to ? document.querySelector<HTMLElement>(`.folderslot[data-id="${to}"] .foldercard`) : null;
        mark(card ? { gap: { host: card, before: card.querySelector(':scope > .foldercard__foot') } } : null);
      },
      drop: (id) => {
        const to = hub.list(held?.id);
        const l = hub.list(id);
        clear();
        if (!to || !l) return;
        // Where it was, to put it back exactly: the folder it was in, and its place among the others there.
        const was = hub.parentOf(id)?.id ?? null;
        const sisters = was ? hub.subLists(was) : hub.topLists();
        const next = sisters[sisters.findIndex((x) => x.id === id) + 1]?.id ?? null;
        if (!hub.setListParent(id, to.id)) return;
        haptic('success');
        toast(`${l.name} is in ${to.name}`, {
          undo: () => {
            hub.setListParent(id, was);
            hub.moveList(id, next);
          },
        });
      },
      lift: (id) => {
        lifted = id;
        clear();
      },
      end: () => {
        lifted = null;
        clear();
      },
    };
    return { target, over };
  }, [hub, toast]);
}

/** As the bar shows a folder, for a card lifted over it. */
export const barTabOf = tabOf;

/** A folder's pin while arranging: a white + when it's not in the bar, an ink pin when it is. */
function FolderPin({ list, pins, index }: { list: List; pins: string[]; index: number }) {
  const hub = useHub();
  const on = pins.includes(listKey(list.id));
  const label = on ? `${list.name} is pinned to the bar` : `Pin ${list.name} to the bar`;
  return (
    <button
      type="button"
      className={`folderpin${on ? ' is-in' : ''}`}
      style={{ '--i': index } as CSSProperties}
      aria-pressed={on}
      aria-disabled={!on && pins.length >= MAX_PINS ? true : undefined}
      aria-label={label}
      title={label}
      onClick={() => tapPin(hub, list)}
    >
      {on ? (
        <span className="folderpin__in">
          <Icon name={G.pinToBar} />
        </span>
      ) : (
        <AddDisc />
      )}
    </button>
  );
}

/** A folder card in the grid: drag it to reorder (a long press on phones), or onto the bar to pin it there. */
export function SortableFolder({ list, arranging, pins, index }: { list: List; arranging: boolean; pins: string[]; index: number }) {
  const hub = useHub();
  const s = useSortableItem(list.id);
  return (
    <div
      ref={s.ref}
      data-id={list.id}
      className={`folderslot ${s.className}`}
      style={{ ...s.style, '--tilt': `${tilt(list.id)}deg` } as CSSProperties}
      {...s.props}
    >
      <FolderCard list={list} onClick={arranging ? () => tapPin(hub, list) : undefined} />
      {arranging ? (
        <FolderPin list={list} pins={pins} index={index} />
      ) : (
        // On a phone there's no right click: the folder's menu, from three dots on its corner.
        <button type="button" className="foldermore" aria-label={`More for ${list.name}`} onClick={() => openFolderMenu(list.id)}>
          <Icon name={G.more} />
        </button>
      )}
    </div>
  );
}

/** A folder lifts with its own tilt, plus 3deg, and lands back at its tilt. */
export const folderLean = (id: string) => ({ rest: tilt(id) + 3, land: tilt(id) });

/** A folder as a card: its name, what's open in it, whose it is, its glyph. A tap opens it. */
export function FolderCard({ list, onClick }: { list: List; onClick?: () => void }) {
  const hub = useHub();
  const count = folderCount(hub, list);
  // A folder with folders in it looks it: more sheets peek out behind.
  const inside = hub.subLists(list.id).length;
  return (
    <button
      type="button"
      className={`ccard ccard--md foldercard${inside ? ' foldercard--stack' : ''}`}
      data-inside={inside || undefined}
      style={{ ...lineVars(list.color), ['--tilt' as string]: `${tilt(list.id)}deg` }}
      onClick={onClick ?? (() => navigate({ name: 'list', id: list.id }))}
      data-drag
      data-drop-list={list.id}
      // A right click: the folder's own menu (move, template, archive, delete), without opening it.
      onContextMenu={onRightClick(() => openFolderMenu(list.id))}
    >
      {/* The name gets the card's whole width; the glyph sits low, by the count. */}
      <span className="ccard__top">
        <span className="ccard__title foldercard__name" dir="auto">
          {list.name}
        </span>
      </span>
      <span className="ccard__sub foldercard__foot">
        <span>
          {list.visibility === 'private' ? <Icon name={VIS_ICON.private} className="ccard__lock" /> : null}
          {count.text}
          {list.visibility !== 'shared' ? ` · ${listVisLabel(hub, list)}` : ''}
        </span>
        {showsGlyph(list.icon) ? <Glyph icon={list.icon} className="ccard__glyph" /> : null}
      </span>
    </button>
  );
}
