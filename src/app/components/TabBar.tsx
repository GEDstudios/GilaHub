import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { setArranging, useBarEdit, withGap } from '../barEdit';
import { useHub, usePartnerHere } from '../context';
import { currentPath, navigate, useRoute } from '../router';
import { activeTabKey, barDensity, inTabsByTab, pinsOf, setPins, tabsOf, unpinInTab, type TabDef } from '../tabs';
import { useOverlays } from '../ui/overlays';
import { useLayer, within } from '../ui/layers';
import { GlyphButton, lineVars } from '../ui/primitives';
import { replay } from '../ui/flip';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { CANCEL_LIFT, centerScroll, clampBubble, EDGE_DWELL, EDGE_STEP_MS, edgeDir, HOLD_MS, HOLD_SLOP, nearestIndex, slotDistance } from '../ui/scrub';
import { useOnce } from '../ui/useOnce';
import { BarEdit, useFresh } from './BarEdit';
import { markEdges, TabBarView, TabMark } from './TabBarView';
import { calm, CLICK_SWALLOW_MS } from '../ui/tokens';
import { listKey, listIdOf } from '../../core/keys';
import { G } from '../ui/glyphs';

/** One finger on the bar: waiting for the hold, then scrubbing (`live`). */
interface Gesture {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  timer: number;
  live: boolean;
  /** The tab under the finger; null above the bar (cancel); undefined before the first pick. */
  key: string | null | undefined;
  /** Up in the tab's fan: the pinned thing under the finger. */
  thing: string | null;
  /** The first tab picked, and whether the finger has been on another since. */
  first: string | null | undefined;
  moved: boolean;
  raf: number;
  /** Reduced motion: no swell. */
  still: boolean;
  /** Dock: which way the finger asks the middle to step, and when it next may. */
  edge: { dir: number; next: number };
}

/** How far (px) beside or above a tab's fan the finger still counts as in it. */
const FAN_REACH = 24;

/** Stand the fan over its tab, kept inside the bar's width. */
function placeFan(nav: HTMLElement, key: string | null): void {
  const fan = nav.querySelector<HTMLElement>('.tabfan');
  const tab = key ? nav.querySelector<HTMLElement>(`.tab[data-key="${CSS.escape(key)}"]`) : null;
  if (!fan || !tab) return;
  const r = nav.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  const left = Math.min(Math.max(t.left + t.width / 2 - fan.offsetWidth / 2, r.left), r.right - fan.offsetWidth) - r.left;
  fan.style.setProperty('--fx', `${Math.round(left)}px`);
}

/** The thing in the open fan nearest (x, y), or undefined when the finger isn't up in the fan. */
function fanThingAt(nav: HTMLElement, x: number, y: number): string | undefined {
  const fan = nav.querySelector<HTMLElement>('.tabfan');
  const rows = fan ? [...fan.querySelectorAll<HTMLElement>('[data-thing]')] : [];
  if (!fan || !rows.length) return undefined;
  const f = fan.getBoundingClientRect();
  if (x < f.left - FAN_REACH || x > f.right + FAN_REACH || y < f.top - FAN_REACH || y > f.bottom + FAN_REACH) return undefined;
  let best = rows[0];
  let bd = Infinity;
  for (const el of rows) {
    const b = el.getBoundingClientRect();
    const d = Math.abs(y - (b.top + b.height / 2));
    if (d < bd) [best, bd] = [el, d];
  }
  return best.dataset.thing;
}

/**
 * What's pinned inside a tab, fanned out over it: held, slide up onto one and let go; let go on
 * the tab instead and it stays open to tap. Its head names the tab (in place of the bubble).
 * On a computer the top bar opens the same card under a tab the pointer rests on (TopNav).
 */
export function TabFan({
  tab,
  things,
  lit,
  open,
  onGo,
  onOut,
}: {
  tab: TabDef;
  things: TabDef[];
  lit: string | null;
  open: boolean;
  onGo: (t: TabDef) => void;
  /** Open, each row has an × that takes it out of the tab. */
  onOut?: (t: TabDef) => void;
}) {
  return (
    <div className={`tabfan${open ? ' is-open' : ''}`} role="menu" aria-label={`Pinned in ${tab.label}`}>
      <span className="tabfan__head" aria-hidden="true">
        <TabMark t={tab} />
        <span dir="auto">{tab.label}</span>
      </span>
      {things.map((t) => (
        <div key={t.key} className={`tabfan__row${t.key === lit ? ' is-lit' : ''}`} data-thing={t.key} onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            className="tabfan__go"
            style={t.color && t.icon ? lineVars(t.color) : undefined}
            onClick={() => onGo(t)}
          >
            <span className="tabfan__mark">
              <TabMark t={t} />
            </span>
            <span className="tabfan__label" dir="auto">
              {t.label}
            </span>
          </button>
          {open && onOut ? <GlyphButton icon={G.close} label={`Take ${t.label} out of ${tab.label}`} className="tabfan__out" onClick={() => onOut(t)} /> : null}
        </div>
      ))}
    </div>
  );
}

const onPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 959px)').matches;

/**
 * Hold-and-scrub on the live bar (TabBarView): hold still for a moment and slide; the tab under
 * the finger lights up and swells, a bubble names it, and letting go goes there (lift above the
 * bar to cancel). In the dock the middle steps one tab at a time once the finger rests past the
 * outermost tab in view. An edited bar (BarEdit) never scrubs: holding it drags.
 */
function useBarScrub({
  tabs,
  inside,
  navRef,
  scrollRef,
  onPick,
  onOpen,
  onTouch,
}: {
  tabs: TabDef[];
  /** What's pinned inside each tab: held, a tab fans them out above it. */
  inside: ReadonlyMap<string, TabDef[]>;
  navRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** A tab, or a thing from a tab's fan. */
  onPick: (t: TabDef) => void;
  /** Let go on the tab it began on, which has things inside: its fan stays open (null: close it). */
  onOpen: (key: string | null) => void;
  /** Any finger on the bar (the one-time hint leaves). */
  onTouch?: () => void;
}): { scrubKey: string | null; thing: string | null; held: boolean; navProps: HTMLAttributes<HTMLElement>; bubble: ReactNode } {
  const [scrub, setScrub] = useState<{ key: string | null; thing: string | null } | null>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const g = useRef<Gesture | null>(null);
  const swallow = useRef(false);
  const tabsRef = useRef<TabDef[]>(tabs);
  tabsRef.current = tabs;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const insideRef = useRef(inside);
  insideRef.current = inside;

  /** Put the bubble over the finger, inside the bar. */
  const placeBubble = useCallback(() => {
    const s = g.current;
    const nav = navRef.current;
    const b = bubbleRef.current;
    if (!s || !nav || !b) return;
    const r = nav.getBoundingClientRect();
    b.style.setProperty('--bx', `${clampBubble(s.x, b.offsetWidth, r.left, r.right) - r.left}px`);
  }, [navRef]);

  const end = useCallback(() => {
    const s = g.current;
    g.current = null;
    if (!s) return;
    clearTimeout(s.timer);
    cancelAnimationFrame(s.raf);
    const nav = navRef.current;
    if (!s.live || !nav) return;
    try {
      if (nav.hasPointerCapture(s.id)) nav.releasePointerCapture(s.id);
    } catch {
      /* already gone */
    }
    nav.querySelectorAll<HTMLElement>('.tab').forEach((el) => el.style.removeProperty('--d'));
    setScrub(null);
  }, [navRef]);

  /** One frame of scrubbing: find the tab under the finger, magnify, place the bubble, step the dock. */
  const frame = useCallback(
    (now: number) => {
      const s = g.current;
      const nav = navRef.current;
      if (!s?.live || !nav) return;
      const bar = nav.getBoundingClientRect();
      placeFan(nav, s.key ?? null);
      // Up in the open fan: the thing nearest the finger lights; the tab stays as it is.
      const fan = s.y < bar.top ? fanThingAt(nav, s.x, s.y) : undefined;
      if (fan !== undefined) {
        if (fan !== s.thing) {
          if (fan) haptic('select');
          s.thing = fan;
          setScrub({ key: s.key ?? null, thing: fan });
        }
        placeBubble();
        s.raf = requestAnimationFrame(frame);
        return;
      }
      if (s.thing) {
        s.thing = null;
        setScrub({ key: s.key ?? null, thing: null });
      }
      const cancel = s.y < bar.top - CANCEL_LIFT;
      const sc = scrollRef.current;
      const view = sc?.getBoundingClientRect();
      const els = [...nav.querySelectorAll<HTMLElement>('.tab')];
      const rects = els.map((el) => el.getBoundingClientRect());
      const x = Math.min(Math.max(s.x, bar.left), bar.right);
      // Only tabs you can see can be picked: in the dock, a middle tab's center must be in view.
      const inView: number[] = [];
      const centers = rects.map((r, i) => {
        const c = r.left + r.width / 2;
        if (!sc?.contains(els[i])) return c;
        if (view && (c < view.left || c > view.right)) return Infinity;
        inView.push(c);
        return c;
      });
      const i = cancel ? -1 : nearestIndex(x, centers);
      const magnify = !cancel && !s.still;
      els.forEach((el, j) => {
        const d = magnify ? slotDistance(x, rects[j].left + rects[j].width / 2, rects[j].width) : 9;
        el.style.setProperty('--d', Math.min(d, 9).toFixed(3));
      });
      const key = i >= 0 ? (els[i].dataset.key ?? null) : null;
      if (key !== s.key) {
        // The first pick already got the lift; every change after it gets a select.
        if (key && s.key !== undefined) haptic('select');
        if (s.first === undefined) s.first = key;
        else if (key !== s.first) s.moved = true;
        s.key = key;
        setScrub({ key, thing: null });
      }
      // Dock: rest past the outermost tab in view and the middle steps one tab, then another.
      if (sc && view && inView.length) {
        const dir = cancel ? 0 : edgeDir(s.x, view.left, view.right, sc.scrollLeft, sc.scrollWidth - sc.clientWidth, Math.min(...inView), Math.max(...inView));
        if (dir !== s.edge.dir) s.edge = { dir, next: now + EDGE_DWELL };
        else if (dir && now >= s.edge.next) {
          const w = rects[i]?.width || 52;
          sc.scrollBy({ left: dir * w, behavior: s.still ? 'auto' : 'smooth' });
          s.edge.next = now + EDGE_STEP_MS;
        }
        markEdges(sc);
      }
      placeBubble();
      s.raf = requestAnimationFrame(frame);
    },
    [navRef, scrollRef, placeBubble],
  );

  const begin = useCallback(() => {
    const s = g.current;
    const nav = navRef.current;
    if (!s || !nav) return;
    try {
      nav.setPointerCapture(s.id);
    } catch {
      /* the pointer is already gone */
    }
    // A button let go somewhere else (a mouse that left the bar) is no hold.
    if (!nav.hasPointerCapture(s.id)) return end();
    s.live = true;
    s.key = undefined;
    s.still = calm();
    openRef.current(null);
    haptic('lift');
    s.raf = requestAnimationFrame(frame);
  }, [navRef, frame, end]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (g.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    swallow.current = false;
    onTouch?.();
    g.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      x: e.clientX,
      y: e.clientY,
      timer: window.setTimeout(begin, HOLD_MS),
      live: false,
      key: null,
      thing: null,
      first: undefined,
      moved: false,
      raf: 0,
      still: false,
      edge: { dir: 0, next: 0 },
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const s = g.current;
    if (!s || e.pointerId !== s.id) return;
    s.x = e.clientX;
    s.y = e.clientY;
    // Moving first means a tap that slipped, or a swipe that scrolls natively.
    if (!s.live && Math.hypot(s.x - s.x0, s.y - s.y0) > HOLD_SLOP) end();
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const s = g.current;
    if (!s || e.pointerId !== s.id) return;
    if (!s.live) return end();
    // The release must not also click the tab the gesture began on.
    swallow.current = true;
    setTimeout(() => (swallow.current = false), CLICK_SWALLOW_MS);
    const t = s.key ? tabsRef.current.find((tab) => tab.key === s.key) : undefined;
    const inner = t ? insideRef.current.get(t.key) : undefined;
    const thing = s.thing ? inner?.find((x) => x.key === s.thing) : undefined;
    // Held and let go where it began: the tab's fan stays open to tap (a tap goes to the tab itself).
    const stay = !thing && !!t && !s.moved && !!inner?.length;
    end();
    if (stay) {
      haptic('select');
      openRef.current(t.key);
    } else if (thing ?? t) {
      haptic('tick');
      pickRef.current((thing ?? t)!);
    }
  };

  // While scrubbing, a touch must not scroll the dock or the page (React's touch handlers are
  // passive). Every render, since the bar's element is swapped while Folders arranges it.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const hold = (e: TouchEvent) => {
      if (g.current?.live && e.cancelable) e.preventDefault();
    };
    nav.addEventListener('touchmove', hold, { passive: false });
    return () => nav.removeEventListener('touchmove', hold);
  });

  useEffect(() => end, [end]);

  useLayoutEffect(() => {
    if (scrub) placeBubble();
  }, [scrub, placeBubble]);

  const scrubTab = scrub?.key ? tabs.find((t) => t.key === scrub.key) : undefined;
  // A tab with a fan is named at the fan's head: no bubble over it.
  const fanned = !!scrubTab && !!inside.get(scrubTab.key)?.length;

  return {
    scrubKey: scrub?.key ?? null,
    thing: scrub?.thing ?? null,
    // Held for the whole gesture, the "Let go to cancel" part too (scrubKey is null there).
    held: scrub !== null,
    navProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: end,
      // Leaving before the hold fires (a mouse sliding off) is not a hold either.
      onPointerLeave: (e) => g.current && !g.current.live && e.pointerId === g.current.id && end(),
      // Only the bar's own capture counts (taking it from the tab underneath also fires this).
      onLostPointerCapture: (e) => e.target === e.currentTarget && g.current?.live && e.pointerId === g.current.id && end(),
      // A held tab must not open the link menu or callout.
      onContextMenu: (e) => g.current && e.preventDefault(),
      onClickCapture: (e) => {
        if (!swallow.current) return;
        swallow.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
    },
    bubble: scrub && !fanned ? (
      <span ref={bubbleRef} className={`tabbar__bubble${scrubTab ? ' is-lit' : ' is-cancel'}`} aria-hidden="true">
        {scrubTab ? <TabMark t={scrubTab} /> : <Icon name={G.close} className="icon--sm" />}
        <span dir="auto">{scrubTab ? scrubTab.label : 'Let go to cancel'}</span>
      </span>
    ) : null,
  };
}

/** Arranging from Folders: tapping a folder's tab finds its folder; Shopping and Chores just stay. */
function findFolder(t: TabDef) {
  const listId = listIdOf(t.key);
  if (!listId) return;
  const el = document.querySelector<HTMLElement>(`.folderslot[data-id="${CSS.escape(listId)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  replay(el, 'is-flash');
}

/**
 * The live bottom bar. A tap goes straight to a tab; hold and slide to pick one (useBarScrub).
 * In dock mode the middle scrolls and keeps the active tab centered.
 * While Folders arranges it, it is a BarEdit; while a folder or token is dragged toward it, it
 * rises with its labels on and opens a gap under the finger (barEdit's aim).
 */
export function TabBar() {
  const route = useRoute();
  const hub = useHub();
  const here = usePartnerHere();
  const { arranging, aim } = useBarEdit();
  const all = tabsOf(hub);
  const { tabs, gap } = withGap(all, aim);
  const on = activeTabKey(hub, route);
  const density = barDensity(all.length);
  const receiving = !!aim;
  const [hint, hinted] = useOnce('scrub-hint', all.length >= 6 && onPhone());

  const navRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inside = inTabsByTab(hub);
  const { toast } = useOverlays();
  // A tab's fan, left open after a hold: Back, Esc, a tap off the bar or on a tab closes it. (The
  // bar counts as inside: the click that ends the hold lands on it.)
  const [open, setOpen] = useState<string | null>(null);
  useLayer(!!open, () => setOpen(null), within('nav.tabbar'));
  const { scrubKey, thing, held, navProps, bubble } = useBarScrub({
    tabs: all,
    inside,
    navRef,
    scrollRef,
    onPick: (t) => {
      window.dispatchEvent(new Event('gila:scrubbed'));
      navigate(t.path);
    },
    onOpen: setOpen,
    onTouch: hint ? hinted : undefined,
  });
  const fanKey = held ? scrubKey : open;
  const fanTab = fanKey && inside.get(fanKey)?.length ? all.find((t) => t.key === fanKey) : undefined;
  useLayoutEffect(() => {
    if (fanTab && navRef.current) placeFan(navRef.current, fanTab.key);
  }, [fanTab]);

  // Dock: keep the active tab centered, and the edge fades honest.
  const first = useRef(true);
  const tabKeys = all.map((t) => t.key).join('|');
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (!sc) {
      first.current = true;
      return;
    }
    const el = sc.querySelector<HTMLElement>('.tab.is-on');
    if (el) sc.scrollTo({ left: centerScroll(el.offsetLeft, el.offsetWidth, sc.clientWidth, sc.scrollWidth), behavior: first.current || calm() ? 'auto' : 'smooth' });
    first.current = false;
    markEdges(sc);
  }, [on, tabKeys, density, arranging, receiving]);

  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const edges = () => markEdges(sc);
    sc.addEventListener('scroll', edges, { passive: true });
    window.addEventListener('resize', edges);
    return () => {
      sc.removeEventListener('scroll', edges);
      window.removeEventListener('resize', edges);
    };
  }, [density, arranging, receiving]);

  const fresh = useFresh(pinsOf(hub), scrollRef);

  // A full bar says no to a newcomer, once each time it is aimed at.
  const refusing = !!aim?.refusing;
  useEffect(() => {
    if (refusing) replay(navRef.current, 'is-refusing');
  }, [refusing]);

  // The one-time hint leaves after six seconds really on screen: time under a sheet or a toast
  // (which would cover it) doesn't count. A first touch on the bar sends it away too.
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!hint) return;
    let shown = 0;
    const tick = () => {
      const hidden = !!document.querySelector('.sheet, .toasts .toast');
      setCovered(hidden);
      if (!hidden && (shown += 250) >= 6000) hinted();
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [hint, hinted]);

  if (arranging) return <BarEdit tabs={tabs} gap={gap} navRef={navRef} onPins={(next) => setPins(hub, next)} onTab={findFolder} end={<ArrangeButton on />} />;

  return (
    <TabBarView
      tabs={tabs}
      activeKey={on}
      scrubKey={scrubKey}
      held={held}
      editing={receiving}
      receiving={receiving}
      gap={gap}
      slotClass={(k) => (k === fresh ? 'is-new' : undefined)}
      // My partner is on a folder now: its tab (or the pinned one it's inside) glows.
      live={here?.listId ? new Set([listKey(here.listId), ...hub.listPath(here.listId).map((l) => listKey(l.id))]) : undefined}
      navRef={navRef}
      scrollRef={scrollRef}
      onTab={(t, e) => {
        e.preventDefault();
        setOpen(null);
        navigate(t.path);
      }}
      navProps={receiving ? undefined : navProps}
      end={receiving ? undefined : <ArrangeButton />}
    >
      {fanTab && !receiving ? (
        <TabFan
          tab={fanTab}
          things={inside.get(fanTab.key) ?? []}
          lit={held ? thing : null}
          open={!held}
          onGo={(t) => {
            setOpen(null);
            navigate(t.path);
          }}
          onOut={(t) => toast(`Taken out of ${fanTab.label}`, { undo: unpinInTab(hub, fanTab.key, t.key) })}
        />
      ) : null}
      {bubble}
      {hint && !receiving && !scrubKey && !bubble && !covered ? (
        <span className="tabbar__hint" role="status">
          <Icon name={G.holdHint} className="icon--sm" />
          Hold and slide to pick
        </span>
      ) : null}
    </TabBarView>
  );
}

/**
 * The bar's ✎, at its far end (on a computer, just after the top bar's tabs): it arranges the bar
 * on Folders, where folders can be dragged in. While it's arranged, it is the Done.
 */
export function ArrangeButton({ on = false, className = 'tabbar__end' }: { on?: boolean; className?: string }) {
  return (
    <span className={className} onPointerDown={(e) => e.stopPropagation()}>
      <GlyphButton
        icon={on ? G.done : G.edit}
        filled={on}
        label={on ? 'Done arranging the bar' : 'Arrange the bar'}
        onClick={() => {
          haptic('select');
          if (on) return setArranging(false);
          if (currentPath() !== '/lists') navigate('/lists');
          setArranging(true);
        }}
      />
    </span>
  );
}
