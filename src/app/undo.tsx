import type { Hub } from '../core/hub';
import { History } from '../core/history';
import type { Store } from '../core/store';
import { Sheet } from './ui/overlays';

/**
 * Undo and redo, everywhere (⌘Z / Ctrl+Z, ⇧⌘Z / Ctrl+Y): one History per store. Only what I did
 * counts: writes in the moments after I touched, clicked or typed, not the app's own upkeep
 * (repeats rolling over, a sync), and not my settings.
 */
const histories = new WeakMap<Store, History>();
let lastInput = 0;
let watching = false;

function watchInput(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const mark = () => (lastInput = performance.now());
  for (const ev of ['pointerdown', 'keydown', 'input', 'change', 'drop', 'paste'] as const) window.addEventListener(ev, mark, { capture: true, passive: true });
  // A drag ends on a pointerup a while after its pointerdown.
  window.addEventListener('pointerup', mark, { capture: true, passive: true });
}

function historyOf(hub: Hub): History {
  let h = histories.get(hub.store);
  if (!h) {
    watchInput();
    h = new History(hub.store, { record: (t) => t !== 'settings' && performance.now() - lastInput < 4000 });
    histories.set(hub.store, h);
  }
  return h;
}

export function useHistory(hub: Hub): History {
  return historyOf(hub);
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = () => (isMac() ? '⌘' : 'Ctrl');

/** By where they work. In `keys`: MOD is ⌘ or Ctrl; "…" a range; "/" between two that do the same. */
const SHORTCUTS: Array<{ where: string; keys: Array<{ keys: string[]; what: string }> }> = [
  {
    where: 'Anywhere',
    keys: [
      { keys: ['N'], what: 'New task (here)' },
      { keys: ['⇧', 'N'], what: 'New folder (here)' },
      { keys: ['/'], what: 'Search' },
      { keys: ['MOD', 'K'], what: 'Search, from a field too' },
      { keys: ['MOD', 'Z'], what: 'Undo' },
      { keys: ['MOD', '⇧', 'Z'], what: 'Redo' },
      { keys: ['Esc'], what: 'Close what’s on top' },
      { keys: ['?'], what: 'These shortcuts' },
    ],
  },
  {
    where: 'Getting around',
    keys: [
      { keys: ['1', '…', '9'], what: 'A place on the bar' },
      { keys: ['G', 'T'], what: 'Today' },
      { keys: ['G', 'F'], what: 'Folders' },
      { keys: ['G', 'S'], what: 'Settings' },
    ],
  },
  {
    where: 'The tasks on a page',
    keys: [
      { keys: ['↓', '↑'], what: 'To the next, the one before (J, K too)' },
      { keys: ['Enter'], what: 'Open it' },
      { keys: ['X'], what: 'Tick it (Space too)' },
      { keys: ['U'], what: 'Urgent, or not' },
    ],
  },
  {
    where: 'On a task, a folder, or a new task',
    keys: [{ keys: ['MOD', 'V'], what: 'Add the picture you copied' }],
  },
  {
    where: 'In search',
    keys: [
      { keys: ['↓', '↑'], what: 'Through the results' },
      { keys: ['Enter'], what: 'To the first result (or the one lit); nothing found: a new task' },
    ],
  },
  {
    where: 'Writing a new task',
    keys: [
      { keys: ['Enter'], what: 'Add it' },
      { keys: ['MOD', 'Enter'], what: 'Add it, from the note or a subtask' },
    ],
  },
];

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet onClose={onClose} title="Shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.where} className="keys__group">
          <h3 className="keys__where">{g.where}</h3>
          <ul className="keys">
            {g.keys.map((s) => (
              <li key={s.what} className="keys__row">
                <span className="keys__what">{s.what}</span>
                <span className="keys__keys">
                  {s.keys.map((k, i) => (k === '…' ? <span key={i}>–</span> : <kbd key={i}>{k === 'MOD' ? MOD() : k}</kbd>))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Sheet>
  );
}
