import { leavingByBack } from '../router';
import { useEffect, useRef, useState, useLayoutEffect, type RefObject } from 'react';

/**
 * A title edited in place: a borderless textarea that grows with its text. Enter saves,
 * an empty title goes back to what it was. Used on the item's and the folder's color card, and
 * for a subtask's name in its row.
 */
export function AutoTitle({
  value,
  onSave,
  readOnly,
  label = 'Title',
  className = 'hero__titleinput',
  placeholder,
  optional = false,
  onDraft,
  caret,
  onDone,
}: {
  value: string;
  onSave: (v: string) => void;
  readOnly?: boolean;
  label?: string;
  className?: string;
  placeholder?: string;
  /** It can be left empty (a description), and emptying it saves that. */
  optional?: boolean;
  /** What's written right now, not saved yet (null once saved or put back): for the page's Back question. */
  onDraft?: (v: string | null) => void;
  /** It appears already being written (a subtask's name, tapped in its row): the cursor goes here in its text. */
  caret?: number;
  /** It let go: saved, or put back. */
  onDone?: () => void;
}) {
  const [v, setV] = useState(value);
  const ref = useAutosize(v);
  // Escape puts it back: said here, for the blur that follows at once (it still sees what was typed).
  const putBack = useRef(false);
  useEffect(() => setV(value), [value]);
  // (In the layout pass, so it's still inside the tap that brought it: a phone only raises its
  // keyboard for that.)
  useLayoutEffect(() => {
    if (caret == null) return;
    ref.current?.focus();
    ref.current?.setSelectionRange(caret, caret);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <textarea
      ref={ref}
      className={className}
      dir="auto"
      rows={1}
      value={v}
      placeholder={placeholder}
      readOnly={readOnly}
      aria-label={label}
      enterKeyHint="done"
      onChange={(e) => {
        const next = e.target.value.replace(/\n/g, ' ');
        setV(next);
        onDraft?.(next.trim() && next.trim() !== value ? next : null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
        if (e.key === 'Escape') {
          // Only the edit, not what it's in (ui/layers.ts).
          e.preventDefault();
          putBack.current = true;
          setV(value);
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
      onBlur={() => {
        const t = putBack.current ? value : v.trim();
        putBack.current = false;
        // Left by the phone's Back: the page asks (keep or put back), with what's written still here.
        if (leavingByBack() && onDraft) return;
        if (leavingByBack()) setV(value);
        else if ((t || optional) && t !== value) onSave(t);
        else setV(value);
        onDraft?.(null);
        onDone?.();
      }}
    />
  );
}

/**
 * Where in a piece of text a tap landed, as a place in its words, so the cursor can start there
 * once it turns into a field. A tap anywhere else is the end of it.
 */
export function caretAt(el: HTMLElement | null, x: number, y: number, length: number): number {
  type Doc = { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const doc = document as unknown as Doc;
  const pos = doc.caretPositionFromPoint?.(x, y);
  const range = pos ? null : doc.caretRangeFromPoint?.(x, y);
  const node = pos?.offsetNode ?? range?.startContainer;
  const at = pos?.offset ?? range?.startOffset ?? length;
  return node && node.nodeType === Node.TEXT_NODE && el?.contains(node) ? Math.min(at, length) : length;
}

/**
 * A name being written (a new folder's): the same growing, wrapping field, one paragraph long.
 * Enter is "done" (it submits the form it's in), not a new line.
 */
export function GrowField({
  value,
  onChange,
  className,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  label: string;
}) {
  const ref = useAutosize(value);
  return (
    <textarea
      ref={ref}
      className={className}
      dir="auto"
      rows={1}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      data-autofocus
      enterKeyHint="done"
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).form?.requestSubmit();
        }
      }}
    />
  );
}

/** A textarea that grows with what's in it (one line to start). Pass a ref of your own to share it. */
export function useAutosize(value: string, own?: RefObject<HTMLTextAreaElement | null>) {
  const mine = useRef<HTMLTextAreaElement>(null);
  const ref = own ?? mine;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [ref, value]);
  return ref;
}
