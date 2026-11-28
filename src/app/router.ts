import { useSyncExternalStore } from 'react';
import { openSearch } from './search';
import { watchers } from './ui/watchers';

export type Route =
  | { name: 'today' }
  | { name: 'shop' }
  | { name: 'chores' }
  | { name: 'lists' }
  | { name: 'list'; id: string }
  | { name: 'item'; id: string }
  | { name: 'settings' };

function parseRoute(path: string): Route {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/' || p === '/today') return { name: 'today' };
  if (p === '/shop') return { name: 'shop' };
  if (p === '/chores') return { name: 'chores' };
  if (p === '/lists') return { name: 'lists' };
  if (p === '/settings') return { name: 'settings' };
  let m = p.match(/^\/l\/([A-Za-z0-9]+)$/);
  if (m) return { name: 'list', id: m[1] };
  m = p.match(/^\/i\/([A-Za-z0-9]+)$/);
  if (m) return { name: 'item', id: m[1] };
  return { name: 'today' };
}

export function href(r: Route): string {
  switch (r.name) {
    case 'today':
      return '/';
    case 'list':
      return `/l/${r.id}`;
    case 'item':
      return `/i/${r.id}`;
    default:
      return `/${r.name}`;
  }
}

const { tell: emit, watch } = watchers();
let depth = 0; // in-app history depth, so Back knows whether it can pop

/**
 * Open sheets take a step in the history, so the phone's Back (or a swipe back) closes the
 * sheet you're on, not the screen under it. A sheet closed another way (×, a pull, Create)
 * takes its step back out; a navigation made meanwhile waits for that, so it isn't undone.
 */
type SheetStep = {
  id: number;
  /** Back took its step: put it away. */
  close: () => void;
  /** Put it away another way (Esc, a new page). A question that waits to be asked (unsaved work) has none. */
  dismiss?: () => void;
  /** That question: ask it now (Esc on a sheet with unsaved work asks, as Back does). */
  ask?: () => void;
  /** Something small over the page (a panel, a menu, search, an edit mode): a new page puts it away. */
  soft?: boolean;
  popped: boolean;
  pushed: boolean;
  done: boolean;
};
const sheetSteps: SheetStep[] = [];
let sheetSeq = 1;
let unwinding = 0;
let waiting: Array<() => void> = [];

/**
 * Take back out the history steps of everything that has closed and sits on top (one go, however
 * many). A step that closed under one still open waits there, and goes when that one does, so
 * no dead step is ever left for Back to land on.
 */
function unwindClosed(): void {
  let n = 0;
  for (let i = sheetSteps.length - 1; i >= 0 && sheetSteps[i].done; i--) n++;
  if (!n) return;
  const gone = sheetSteps.splice(sheetSteps.length - n, n);
  const inHistory = gone.filter((s) => s.pushed && !s.popped).length;
  // Only when the history's top really is one of these (a navigation since must never be undone).
  const top = typeof history !== 'undefined' ? (history.state as { gilaSheet?: number } | null)?.gilaSheet : undefined;
  if (inHistory && !memory && typeof history !== 'undefined' && gone.some((s) => s.id === top)) {
    unwinding++;
    history.go(-inHistory);
  }
}

export function sheetOpened(close: () => void, more: { dismiss?: () => void; ask?: () => void; soft?: boolean } = {}): { closed: () => void; top: () => boolean } {
  const step: SheetStep = { id: sheetSeq++, close, ...more, popped: false, pushed: false, done: false };
  const push = () => {
    if (step.done || memory || typeof history === 'undefined') return;
    try {
      history.pushState({ gilaSheet: step.id }, '', location.href);
      step.pushed = true;
    } catch {
      /* sandboxed: no step */
    }
  };
  // A sheet that just closed may still be taking its step back (that's async): add ours after,
  // or the browser takes ours instead.
  if (unwinding > 0) waiting.push(push);
  else push();
  sheetSteps.push(step);
  return {
    closed: () => {
      if (step.done) return;
      step.done = true;
      // Back already took its step (it's off the list): nothing to undo.
      if (!sheetSteps.includes(step)) return;
      unwindClosed();
    },
    // Nothing on screen is open over it (a question waiting to be asked isn't on screen).
    top: () => !step.done && sheetSteps.includes(step) && !sheetSteps.slice(sheetSteps.indexOf(step) + 1).some((s) => !s.done && s.dismiss),
  };
}

/**
 * Esc: put away the last thing opened, and only that. A sheet with unsaved work asks first
 * (save, or discard), as Back does. False: nothing to put away.
 */
export function dismissTop(): boolean {
  const live = sheetSteps.filter((s) => !s.done);
  const top = live[live.length - 1];
  if (!top) return false;
  if (top.dismiss) {
    top.dismiss();
    return true;
  }
  // On top is a question waiting. Unsaved work on a page (nothing open): Esc isn't leaving.
  const under = live[live.length - 2];
  if (!under?.dismiss) return false;
  // A panel opened before the words were written goes first; else the sheet asks.
  if (under.soft) under.dismiss();
  else top.ask?.();
  return true;
}

/**
 * Leaving by Back: for a moment after the phone's Back, a field being written cancels instead of
 * saving as it loses focus (AutoTitle), the way Back means "never mind".
 */
let backAt = 0;
export const leavingByBack = (): boolean => Date.now() - backAt < 600;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    // A sheet's own step, taken back out after it closed: nothing else moves (and it isn't Back).
    if (unwinding > 0) {
      unwinding--;
      if (!unwinding) {
        const run = waiting;
        waiting = [];
        run.forEach((fn) => fn());
      }
      return;
    }
    // The phone's Back, for real.
    backAt = Date.now();
    // Back with a sheet open: that sheet closes; the screen stays.
    const top = sheetSteps.pop();
    if (top) {
      top.popped = true;
      top.close();
      // Anything under it that had already closed goes with it.
      unwindClosed();
      return;
    }
    depth = Math.max(0, depth - 1);
    emit();
  });
}

/**
 * Sandboxed frames (previews, embeds) may refuse pushState. Then we keep a small
 * in-memory history instead, so the app still navigates normally.
 */
let memory: string[] | null = null;

/** Run once any sheet that just closed has taken its step back out of the history. */
export function afterSheets(fn: () => void): void {
  if (unwinding > 0) waiting.push(fn);
  else fn();
}

/** The path on screen now (also in a sandboxed frame, where history is kept in memory). */
export function currentPath(): string {
  return memory ? memory[memory.length - 1] : location.pathname;
}

export function navigate(to: Route | string, opts: { replace?: boolean } = {}): void {
  const url = typeof to === 'string' ? to : href(to);
  // Search isn't a page: it opens over the one you're on.
  if (url.split('?')[0] === '/search') {
    openSearch();
    return;
  }
  // What was open over the page (search, a menu, a panel) goes first, and its step with it.
  const over = sheetSteps.filter((s) => s.soft && !s.done);
  for (const s of over) {
    s.done = true;
    s.dismiss?.();
  }
  if (over.length) unwindClosed();
  // A sheet that just closed is still taking its step back: go once it has.
  if (unwinding > 0) {
    waiting.push(() => navigate(to, opts));
    return;
  }
  if (url === currentPath() + (memory ? '' : location.search)) return;
  if (!memory) {
    try {
      if (opts.replace) history.replaceState(null, '', url);
      else history.pushState(null, '', url);
    } catch {
      memory = ['/'];
    }
  }
  if (memory) {
    const path = url.split('?')[0];
    if (opts.replace) memory[memory.length - 1] = path;
    else memory.push(path);
  }
  if (!opts.replace) depth++;
  try {
    window.scrollTo({ top: 0 });
  } catch {
    /* ignore */
  }
  emit();
}

/** Go back within the app, or to a sensible parent when opened directly. */
export function back(fallback: Route): void {
  // A sheet that just closed is still taking its step back: go once it has.
  if (unwinding > 0) {
    waiting.push(() => back(fallback));
    return;
  }
  if (memory && memory.length > 1) {
    memory.pop();
    depth = Math.max(0, depth - 1);
    emit();
  } else if (!memory && depth > 0) history.back();
  else navigate(fallback, { replace: true });
}

export function useRoute(): Route {
  const path = useSyncExternalStore(
    watch,
    currentPath,
  );
  return parseRoute(path);
}

export function query(name: string): string | null {
  return new URLSearchParams(location.search).get(name);
}
