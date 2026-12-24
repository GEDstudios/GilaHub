import { useEffect, useRef } from 'react';
import { useOnTop } from './overlays';

/** Where text can be written. */
const FIELD = 'input, textarea, [contenteditable]';

/**
 * The pictures in what's being pasted. In a field, words win: cells or a paragraph copied from
 * another app bring a picture of themselves along, and it's the words that were meant. But a
 * file copied on the computer brings its own name as words, and there it's the picture.
 */
export function imagesIn(data: Pick<DataTransfer, 'files' | 'getData'>, inField: boolean): File[] {
  const files = [...data.files];
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!images.length || !inField) return images;
  const names = new Set(files.map((f) => f.name));
  const lines = data
    .getData('text/plain')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  // (Some give the file's whole path.)
  return lines.every((l) => names.has(l) || names.has(l.split(/[/\\]/).at(-1)!)) ? images : [];
}

/**
 * A picture pasted (Ctrl/⌘ V, or the browser's own Paste) anywhere on this page or in this sheet,
 * whichever is on top: the cursor needn't be in a field. `field` is the one it's in, if it is.
 */
export function usePasteImages(onImages: (files: File[], field: Element | null) => void, enabled = true): void {
  const onTop = useOnTop();
  const latest = useRef({ onImages, onTop });
  latest.current = { onImages, onTop };
  useEffect(() => {
    if (!enabled) return;
    const onPaste = (e: ClipboardEvent) => {
      if (!e.clipboardData || !latest.current.onTop()) return;
      // Search and an edit mode lie over the page without being sheets.
      if (document.querySelector('.searchlayer') || document.documentElement.classList.contains('is-editing')) return;
      const field = e.target instanceof Element ? e.target.closest(FIELD) : null;
      const files = imagesIn(e.clipboardData, !!field);
      if (!files.length) return;
      // Ours: the field mustn't also write the file's name (nor New make tasks of several).
      e.preventDefault();
      e.stopPropagation();
      latest.current.onImages(files, field);
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, [enabled]);
}
