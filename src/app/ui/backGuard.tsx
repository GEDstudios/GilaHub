import { useEffect, useRef, useState } from 'react';
import { afterSheets, sheetOpened } from '../router';
import { Sheet, useOverlays, useSheetHeld } from './overlays';
import { G } from './glyphs';
import { Choices } from './primitives';

/**
 * Unsaved changes, and the phone's Back: once something's been written or changed and not kept
 * yet, Back doesn't just leave, and neither does a sheet's Esc, its ×, a pull down or a tap
 * outside it. It asks: Save, or Discard. Back again on the question leaves, keeping the work
 * (Save); closing it with ×, Esc or a pull keeps you where you were. (The app's own back arrow
 * saves and leaves without asking.)
 */
export function useBackGuard({
  dirty,
  title,
  text,
  saveLabel = 'Save',
  discardLabel = 'Discard',
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  title: string;
  text?: string;
  saveLabel?: string;
  discardLabel?: string;
  /** Keep it, then leave. */
  onSave: () => void;
  /** Throw it away, then leave. */
  onDiscard: () => void;
}) {
  const { openSheet } = useOverlays();
  const [arm, setArm] = useState(0);
  const latest = useRef({ title, text, saveLabel, discardLabel, onSave, onDiscard });
  latest.current = { title, text, saveLabel, discardLabel, onSave, onDiscard };

  const question = () => {
    let chose = false;
    const pick = (fn: () => void) => () => {
      chose = true;
      afterSheets(fn);
    };
    openSheet(
      (close) => <LeaveSheet {...latest.current} onClose={close} onSave={pick(() => latest.current.onSave())} onDiscard={pick(() => latest.current.onDiscard())} />,
      // Closed without choosing: Back again means "just leave", keeping the work (its first
      // choice); ×, Esc or a pull means "not yet", back to writing. (The sheet says how it went:
      // its own unmounting can't be asked, since React rehearses one as it opens in development.)
      (byBack) => {
        if (chose) return;
        if (byBack) afterSheets(() => latest.current.onSave());
        else setArm((n) => n + 1);
      },
    );
  };

  // In a sheet: its ×, a pull down and a tap outside ask too (ui/overlays.tsx).
  useSheetHeld(dirty, question);

  // While there's something unsaved, Back is ours first.
  useEffect(() => {
    if (!dirty) return;
    let popped = false;
    const step = sheetOpened(
      () => {
        popped = true;
        question();
      },
      // Esc on the sheet asks too (router.dismissTop); the step stays until the answer.
      { ask: question },
    );
    return () => {
      if (!popped) step.closed();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, arm]);
}

function LeaveSheet({
  title,
  text,
  saveLabel,
  discardLabel,
  onClose,
  onSave,
  onDiscard,
}: {
  title: string;
  text?: string;
  saveLabel: string;
  discardLabel: string;
  onClose: () => void;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const pick = (fn: () => void) => {
    onClose();
    fn();
  };
  return (
    <Sheet onClose={onClose} title={title}>
      {text ? <p className="sheet__lede">{text}</p> : null}
      <Choices
        choices={[
          { label: saveLabel, icon: G.done, run: () => pick(onSave) },
          { label: discardLabel, icon: G.delete, quiet: true, danger: true, run: () => pick(onDiscard) },
        ]}
      />
    </Sheet>
  );
}
