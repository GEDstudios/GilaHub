/**
 * A folder as a key ("l:<listId>"): what pins on the bar, blocks on Today, a folder page's filter
 * and its groups are keyed by. Always build and read these keys here.
 */
export const listKey = (listId: string): string => `l:${listId}`;
export const listIdOf = (key: string): string | null => (key.startsWith('l:') ? key.slice(2) : null);

/** A task as a key ("t:<itemId>"): what's pinned inside a tab of the bar. */
export const taskKey = (itemId: string): string => `t:${itemId}`;
export const taskIdOf = (key: string): string | null => (key.startsWith('t:') ? key.slice(2) : null);
