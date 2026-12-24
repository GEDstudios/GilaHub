import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { currentPath, sheetOpened } from '../router';
import { clamp, flickSpeed, foldToast, sheetCloses, sheetPull, TOAST_SLOP, toastSwipedAway, type ToastAction } from './motion';
import { calm, EASE, TOAST } from './tokens';
import { isMouse } from './pointer';
import './layers';
import { G } from './glyphs';
import { IconButton } from './primitives';

/**
 * The page under a sheet (or search) doesn't scroll. Counted, so sheets that open over one
 * another, or close out of order, never leave the page stuck: it scrolls again once the last
 * one goes. Returns its own release (safe to call twice).
 */
let scrollLocks = 0;
export function lockScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  scrollLocks++;
  document.documentElement.style.overflow = 'hidden';
  let done = false;
  return () => {
    if (done) return;
    done = true;
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (!scrollLocks) document.documentElement.style.overflow = '';
  };
}

// ---------------------------------------------------------------- sheets

type SheetRender = (close: () => void) => ReactNode;
/** Told once the sheet has gone, and how: by the phone's Back, or any other way (×, Esc, a pull, its own doing). */
type SheetClosed = (byBack: boolean) => void;
interface SheetEntry {
  id: number;
  render: SheetRender;
  closed?: SheetClosed;
}

export interface ToastOpts {
  /** The usual one button: Undo, taking back what the toast just said was done. */
  undo?: () => void;
  /** Another button, or a few (the first is the main one). */
  action?: ToastAction | ToastAction[];
  ms?: number;
  /**
   * Toasts of one group fold into one while it shows ("3 in the cart"); Undo then undoes
   * them all, newest first. `many` words the count.
   */
  group?: string;
  many?: (n: number) => string;
  /**
   * Runs once the toast has gone without a tap on its buttons (timed out, swiped, stepped
   * aside), or the app is put away while it shows: for news to send only if it isn't undone.
   */
  onExpire?: () => void;
}

interface OverlayApi {
  openSheet: (render: SheetRender, closed?: SheetClosed) => number;
  closeSheet: (id?: number) => void;
  /** The sheet on top (null: none open, the page is). */
  topSheet: () => number | null;
  toast: (message: string, opts?: ToastOpts) => void;
}

/** The sheet this is drawn in (null: the page). */
const SheetIdCtx = createContext<number | null>(null);

/** Is what this is drawn in (its sheet, or the page) the one on top? For what's heard by the whole window. */
export function useOnTop(): () => boolean {
  const { topSheet } = useOverlays();
  const mine = useContext(SheetIdCtx);
  return () => topSheet() === mine;
}

/** Plain ticks in a row fold into one toast: "3 done". */
export const doneMany = (n: number) => `${n} done`;

const OverlayCtx = createContext<OverlayApi | null>(null);

export function useOverlays(): OverlayApi {
  const v = useContext(OverlayCtx);
  if (!v) throw new Error('OverlayProvider missing');
  return v;
}

interface ToastEntry {
  id: number;
  message: string;
  actions: ToastAction[];
  /** The screen it was said on: it folds only with toasts from there. */
  route: string;
  group?: string;
  many?: (n: number) => string;
  onExpire?: () => void;
  count: number;
  /** Bumps when a toast of its group folds in, so it pops again. */
  bump: number;
  leaving?: boolean;
}

/** At most this many toasts show at once; older ones step aside. */
const MAX_TOASTS = 2;

let seq = 1;

export function OverlayProvider({ children }: { children: ReactNode }) {
  const [sheets, setSheets] = useState<SheetEntry[]>([]);
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const open = useRef<SheetEntry[]>([]);
  open.current = sheets;
  const live = useRef<ToastEntry[]>([]);
  live.current = toasts;
  const timers = useRef(new Map<number, { t?: ReturnType<typeof setTimeout>; end: number }>());
  const top = useKeyboardNearBottom();

  const closeSheet = useCallback((id?: number) => {
    setSheets((s) => (id === undefined ? s.slice(0, -1) : s.filter((x) => x.id !== id)));
  }, []);

  const openSheet = useCallback((render: SheetRender, closed?: SheetClosed) => {
    const id = seq++;
    setSheets((s) => [...s, { id, render, closed }]);
    return id;
  }, []);

  const topSheet = useCallback(() => open.current.at(-1)?.id ?? null, []);

  /** `acted`: one of its buttons was tapped, so it doesn't expire. */
  const dismiss = useCallback((id: number, acted = false) => {
    const t = timers.current.get(id)?.t;
    if (t) clearTimeout(t);
    timers.current.delete(id);
    const gone = live.current.find((x) => x.id === id);
    if (!acted && !gone?.leaving) gone?.onExpire?.();
    // Straight into `live` too, so a toast added right after keeps this one leaving.
    live.current = live.current.map((x) => (x.id === id ? { ...x, leaving: true, onExpire: undefined } : x));
    setToasts(live.current);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 200);
  }, []);

  const arm = useCallback(
    (id: number, ms: number) => {
      const t = timers.current.get(id)?.t;
      if (t) clearTimeout(t);
      timers.current.set(id, { t: setTimeout(() => dismiss(id), ms), end: Date.now() + ms });
    },
    [dismiss],
  );

  /** A finger on a toast holds it; letting go gives it a little more time. */
  const hold = useCallback(
    (id: number, held: boolean) => {
      if (!live.current.some((x) => x.id === id && !x.leaving)) return;
      const t = timers.current.get(id);
      if (t?.t) clearTimeout(t.t);
      if (held) timers.current.set(id, { end: t?.end ?? Date.now() });
      else arm(id, Math.max(1500, (t?.end ?? 0) - Date.now()));
    },
    [arm],
  );

  const toast = useCallback<OverlayApi['toast']>(
    (message, opts = {}) => {
      const actions = [...(opts.undo ? [{ label: 'Undo', run: opts.undo }] : []), ...(opts.action ? [opts.action].flat() : [])];
      const ms = opts.ms ?? (actions.length ? TOAST.withAction : TOAST.normal);
      const route = currentPath();
      // The same words twice in a row are one toast (it bumps) rather than two stacked.
      const next = { message, actions, route, group: opts.group ?? (actions.length ? undefined : `say:${message}`), many: opts.many, onExpire: opts.onExpire };
      // A toast from a screen you've left steps aside: its Undo would reach where you can't see.
      for (const old of live.current) if (!old.leaving && old.route !== route) dismiss(old.id);
      const here = live.current.filter((x) => !x.leaving && x.route === route);
      const prev = here.at(-1);
      const folded = prev ? foldToast(prev, next) : null;
      if (prev && folded) {
        const [a, b] = [prev.onExpire, next.onExpire];
        const onExpire = a && b ? () => (a(), b()) : (a ?? b);
        const entry = { ...folded, onExpire, bump: prev.bump + 1 };
        live.current = live.current.map((x) => (x.id === prev.id ? entry : x));
        setToasts(live.current);
        arm(prev.id, ms);
        return;
      }
      const id = seq++;
      for (const old of here.slice(0, Math.max(0, here.length - (MAX_TOASTS - 1)))) dismiss(old.id);
      live.current = [...live.current, { id, ...next, count: 1, bump: 0 }];
      setToasts(live.current);
      arm(id, ms);
    },
    [arm, dismiss],
  );

  // Put away (or closed) while a toast shows: what it holds back goes out now, not never.
  useEffect(() => {
    const flush = (e: Event) => {
      if (e.type === 'visibilitychange' && document.visibilityState === 'visible') return;
      for (const t of live.current) t.onExpire?.();
      live.current = live.current.map((t) => (t.onExpire ? { ...t, onExpire: undefined } : t));
      setToasts(live.current);
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  const api = useMemo(() => ({ openSheet, closeSheet, topSheet, toast }), [openSheet, closeSheet, topSheet, toast]);

  return (
    <OverlayCtx.Provider value={api}>
      {children}
      {sheets.map((s) => (
        <SheetIdCtx.Provider key={s.id} value={s.id}>
          <SheetHost
            onClosed={(byBack) => {
              closeSheet(s.id);
              s.closed?.(byBack);
            }}
            render={s.render}
          />
        </SheetIdCtx.Provider>
      ))}
      {createPortal(
        <div className={`toasts ${top ? 'toasts--top' : ''}`} role="status" aria-live="polite">
          {toasts.map((t) => (
            <Toast key={t.id} entry={t} onDismiss={(acted) => dismiss(t.id, acted)} onHold={(h) => hold(t.id, h)} />
          ))}
        </div>,
        document.body,
      )}
    </OverlayCtx.Provider>
  );
}

/** One toast: swipe it sideways to send it away; a finger on it keeps it. */
function Toast({ entry: t, onDismiss, onHold }: { entry: ToastEntry; onDismiss: (acted: boolean) => void; onHold: (held: boolean) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; dx: number; id: number; samples: Array<[number, number]>; swiping: boolean } | null>(null);
  const [gone, setGone] = useState<number>(0);

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, dx: 0, id: e.pointerId, samples: [[e.timeStamp, e.clientX]], swiping: false };
    onHold(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !el.current) return;
    d.dx = e.clientX - d.x;
    d.samples.push([e.timeStamp, e.clientX]);
    // Still a tap (a thumb on its button wanders a little): the toast stays put and the button
    // keeps the press. Past that it's a swipe, and the toast takes the pointer.
    if (!d.swiping) {
      if (Math.abs(d.dx) <= TOAST_SLOP) return;
      d.swiping = true;
      el.current.setPointerCapture(e.pointerId);
    }
    el.current.style.transition = 'none';
    el.current.style.transform = `translateX(${d.dx}px)`;
    el.current.style.opacity = String(clamp(1 - Math.abs(d.dx) / 220, 0.2, 1));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    onHold(false);
    const node = el.current;
    if (!d || !node || !d.swiping) return;
    if (toastSwipedAway(d.dx, flickSpeed(d.samples))) {
      setGone(Math.sign(d.dx) || 1);
      node.style.transition = calm() ? 'none' : 'transform 200ms var(--ease), opacity 200ms var(--ease)';
      node.style.transform = `translateX(${(Math.sign(d.dx) || 1) * 120}%)`;
      node.style.opacity = '0';
      onDismiss(false);
      e.preventDefault();
      return;
    }
    node.style.transition = calm() ? 'none' : 'transform 320ms var(--spring), opacity 200ms var(--ease)';
    node.style.transform = '';
    node.style.opacity = '';
  };

  return (
    <div
      ref={el}
      key={t.bump}
      className={`toast ${t.actions.length > 1 ? 'toast--stack' : ''} ${t.leaving && !gone ? 'is-leaving' : ''} ${t.bump ? 'is-bumped' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <span className="toast__text" dir="auto">
        {t.message}
      </span>
      {/* Several choices: the words on their own line, the buttons in an even row under them. */}
      <span className="toast__actions">
        {t.actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={`toast__action ${a.label === 'Undo' ? 'toast__action--undo' : ''}`}
            onClick={() => {
              if (gone) return;
              a.run();
              onDismiss(true);
            }}
          >
            {a.label}
          </button>
        ))}
      </span>
    </div>
  );
}

/** True while the keyboard is up for a field near the bottom: toasts then show at the top. */
function useKeyboardNearBottom(): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const check = () => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || !a.matches('input, textarea, [contenteditable="true"]')) return setNear(false);
      const h = window.visualViewport?.height ?? window.innerHeight;
      setNear(a.getBoundingClientRect().bottom > h - 160);
    };
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    window.visualViewport?.addEventListener('resize', check);
    return () => {
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
      window.visualViewport?.removeEventListener('resize', check);
    };
  }, []);
  return near;
}

const SheetClosingCtx = createContext(false);
/** What Esc does to the sheet on top: its own close (the same as its ×), which the sheet tells its host. */
const SheetEscCtx = createContext<{ current: (() => void) | null } | null>(null);
/** Unsaved work in the sheet: the question to ask (save, or discard) before a hand closes it. */
const SheetHeldCtx = createContext<{ current: (() => void) | null } | null>(null);

/**
 * While `dirty`, the sheet this is in doesn't close by its ×, a pull down or a tap outside:
 * it asks first (ui/backGuard.tsx, which answers Back and Esc the same way). Nothing on a page.
 */
export function useSheetHeld(dirty: boolean, ask: () => void): void {
  const held = useContext(SheetHeldCtx);
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!held || !dirty) return;
    const mine = () => latest.current();
    held.current = mine;
    return () => {
      if (held.current === mine) held.current = null;
    };
  }, [held, dirty]);
}

function SheetHost({ render, onClosed }: { render: SheetRender; onClosed: SheetClosed }) {
  const [closing, setClosing] = useState(false);
  const done = useRef(false);
  const step = useRef<{ closed: () => void } | null>(null);
  const esc = useRef<(() => void) | null>(null);
  const held = useRef<(() => void) | null>(null);
  const finish = useCallback(
    (byBack: boolean) => {
      if (done.current) return;
      done.current = true;
      if (!byBack) step.current?.closed();
      setClosing(true);
      setTimeout(() => onClosed(byBack), 210);
    },
    [onClosed],
  );
  const close = useCallback(() => finish(false), [finish]);
  // Its step in the history: the phone's Back closes it (router.sheetOpened). Once per sheet.
  useEffect(() => {
    if (!step.current) step.current = sheetOpened(() => finish(true), { dismiss: () => (esc.current ?? close)() });
  }, [finish, close]);
  return (
    <SheetEscCtx.Provider value={esc}>
      <SheetHeldCtx.Provider value={held}>
        <SheetClosingCtx.Provider value={closing}>{render(close)}</SheetClosingCtx.Provider>
      </SheetHeldCtx.Provider>
    </SheetEscCtx.Provider>
  );
}

/**
 * Pull a sheet down to close it: from its handle or title any time, or from its body once
 * it's scrolled to the top. The scrim fades with the finger; a short pull springs back. A sheet
 * holding unsaved work (`held`) drags heavy, and `leave` asks instead of closing (false: it stays).
 */
function useSheetPull(panel: React.RefObject<HTMLDivElement | null>, scrim: React.RefObject<HTMLDivElement | null>, leave: () => boolean, held: () => boolean) {
  // A re-render mid-pull (a sync, a sheet's own state) must not drop the gesture.
  const latest = useRef({ leave, held });
  latest.current = { leave, held };
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    let s: { x: number; y: number; grip: boolean; on: boolean; held: boolean; dy: number; samples: Array<[number, number]> } | null = null;
    const paint = (dy: number, held: boolean) => {
      const y = sheetPull(dy, held);
      el.style.transform = `translateY(${y}px)`;
      if (scrim.current) scrim.current.style.opacity = String(clamp(1 - y / el.offsetHeight, 0, 1));
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || matchMedia('(min-width: 720px)').matches) return;
      const target = e.target as HTMLElement;
      const grip = !!target.closest('.sheet__handle, .sheet__head');
      // Fields, sliders and sideways strips keep their own gestures.
      if (!grip && target.closest('input, textarea, select, [contenteditable="true"], .tokens--scroll, [data-no-pull]')) return;
      const t = e.touches[0];
      s = { x: t.clientX, y: t.clientY, grip, on: false, held: latest.current.held(), dy: 0, samples: [[e.timeStamp, t.clientY]] };
    };
    const onMove = (e: TouchEvent) => {
      if (!s) return;
      const t = e.touches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (!s.on) {
        if (!s.grip) {
          // The body only pulls when it's at the top and the finger goes down, not sideways.
          if (el.scrollTop > 0 || dy < 0 || Math.abs(dx) > Math.abs(dy)) {
            if (Math.abs(dx) > 6 || Math.abs(dy) > 6) s = null;
            return;
          }
          if (dy < 6) return;
        }
        s.on = true;
        el.classList.add('is-pulling');
      }
      e.preventDefault();
      s.dy = dy;
      s.samples.push([e.timeStamp, t.clientY]);
      paint(dy, s.held);
    };
    const onEnd = () => {
      const d = s;
      s = null;
      if (!d?.on) return;
      el.classList.remove('is-pulling');
      if (sheetCloses(d.dy, el.offsetHeight, flickSpeed(d.samples), d.held) && latest.current.leave()) return;
      const spring = calm() ? 'none' : `transform 420ms ${EASE.springSoft}`;
      el.style.transition = spring;
      el.style.transform = '';
      if (scrim.current) {
        scrim.current.style.transition = calm() ? 'none' : 'opacity 300ms var(--ease)';
        scrim.current.style.opacity = '';
      }
      setTimeout(() => {
        el.style.transition = '';
        if (scrim.current) scrim.current.style.transition = '';
      }, 440);
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [panel, scrim]);
}

/** The sheet chrome. Use inside `openSheet((close) => <Sheet onClose={close}>…</Sheet>)`. */
export function Sheet({
  onClose,
  title,
  children,
  label,
  onOutside,
}: {
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  label?: string;
  /** A tap outside it (on the scrim), when that means more than closing (New: keep what's written). */
  onOutside?: () => void;
}) {
  const closing = useContext(SheetClosingCtx);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  // Closed by hand (its ×, a pull down, a tap outside) with unsaved work in it: it asks first,
  // as Back and Esc do, and stays until the answer.
  const held = useContext(SheetHeldCtx);
  const leave = () => {
    if (held?.current) {
      held.current();
      return false;
    }
    onClose();
    return true;
  };
  useSheetPull(panel, scrim, leave, () => !!held?.current);
  // Esc closes the sheet on top as its × would (ui/layers.ts).
  const esc = useContext(SheetEscCtx);
  if (esc) esc.current = leave;

  // Once per sheet (not per render: typing in it must not move the focus back to the top).
  useEffect(() => {
    const unlock = lockScroll();
    const t = setTimeout(() => {
      // The field marked for it wins over whichever comes first (one selector list would take
      // the first in the page, marked or not).
      const first = panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current?.querySelector<HTMLElement>('input, textarea');
      if (first && isMouse()) first.focus();
    }, 60);
    return () => {
      unlock();
      clearTimeout(t);
    };
  }, []);

  return createPortal(
    <div className={`sheet ${closing ? 'is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === 'string' ? title : undefined)}>
      <div className="sheet__scrim" ref={scrim} onClick={onOutside ?? leave} />
      <div className="sheet__panel" ref={panel}>
        <div className="sheet__handle" aria-hidden="true" />
        {/* One header row for every sheet: its title (or nothing), and × at the end of it, so nothing ever sits under the ×. */}
        <div className={`sheet__head ${title ? '' : 'sheet__head--bare'}`}>
          {title ? <h2 className="sheet__title">{title}</h2> : null}
          <IconButton icon={G.close} label="Close" className="sheet__close" onClick={leave} />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
