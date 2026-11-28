import type { MouseEvent } from 'react';
import { isMouse } from './ui/pointer';

/**
 * A right click opens a thing's "…" menu without going into it: a task or subtask's row, a
 * folder's card. A folder's menu belongs to its screen, so App says how to open it
 * (`provideFolderMenu`) and a card only asks.
 */
let folderMenu: ((listId: string) => void) | null = null;

export function provideFolderMenu(open: ((listId: string) => void) | null): void {
  folderMenu = open;
}

export const openFolderMenu = (listId: string): void => folderMenu?.(listId);

/**
 * For onContextMenu: run `open` on a right click, and keep the browser's own menu away. Only a
 * mouse: a finger held still also asks for a context menu, and there a hold picks the thing up.
 */
export function onRightClick(open: () => void): (e: MouseEvent) => void {
  return (e) => {
    const by = (e.nativeEvent as PointerEvent).pointerType;
    if (by ? by !== 'mouse' : !isMouse()) return;
    if ((e.target as Element).closest('input, textarea, [contenteditable="true"], a[href]')) return;
    e.preventDefault();
    e.stopPropagation();
    open();
  };
}
