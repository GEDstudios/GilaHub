import { relativeAgo } from '../core/dates';
import type { SyncStatus } from '../core/sync';

/**
 * The words Settings says about state (pure, for tests). Short and warm; no technical words.
 */

const MONTH = (d: Date) => d.toLocaleDateString('en', { month: 'long' });
const SHORT = (d: Date) => d.toLocaleDateString('en', { day: 'numeric', month: 'short' });

/** "November", or "November 2025" when it wasn't this year. */
export function togetherSince(createdAt: number, now = Date.now()): string {
  const d = new Date(createdAt);
  return d.getFullYear() === new Date(now).getFullYear() ? MONTH(d) : `${MONTH(d)} ${d.getFullYear()}`;
}

/** The card's one line about us. */
export function usSentence(partner: { name: string; createdAt: number } | null, now = Date.now()): string {
  return partner ? `You and ${partner.name} · together since ${togetherSince(partner.createdAt, now)}` : 'Just you for now.';
}

/** The sync pill on the profile card. */
export function syncLabel(status: SyncStatus, wide = false): string {
  if (status === 'synced') return 'Synced';
  if (status === 'offline') return 'Offline';
  if (status === 'local') return wide ? 'This device' : 'This phone';
  return 'Syncing…';
}

/** The sync dot's title, wherever it shows (my avatar, the sidebar's Settings). */
export function syncTitle(status: SyncStatus): string {
  if (status === 'synced') return 'Synced';
  if (status === 'local') return 'On this device only';
  if (status === 'offline') return 'Offline · saved on this device';
  return 'Syncing';
}

/** Read aloud on the pill: what it says, and what a tap does. */
export function syncAria(status: SyncStatus, lastSyncedAt: number, now = Date.now()): string {
  if (status === 'synced') return `Synced ${lastSyncedAt ? relativeAgo(lastSyncedAt, now) : 'just now'}. Tap to sync now.`;
  if (status === 'local') return 'On this device only. Tap to look for your hub.';
  if (status === 'offline') return 'Offline. Changes are saved here and sync later. Tap to try now.';
  return 'Syncing. Tap to sync now.';
}

/** "Last one: 12 days ago", or "Not yet". */
export function backupSub(lastBackupAt: number | null, now = Date.now()): string {
  if (!lastBackupAt) return 'Not yet';
  const weeks = (now - lastBackupAt) / (7 * 86_400_000);
  return `Last one: ${weeks < 5 ? relativeAgo(lastBackupAt, now) : SHORT(new Date(lastBackupAt))}`;
}

/** Before resetting a device: no backup, or none for a week. */
export function needsBackup(lastBackupAt: number | null, now = Date.now()): boolean {
  return !lastBackupAt || now - lastBackupAt > 7 * 86_400_000;
}

/** The off-site copy, as the hub knows it: is a key set, and when everything was last read with it. */
export interface CopyState {
  on: boolean;
  last: { at: number; seq: number } | null;
  /** How far the hub's log has got. */
  seq: number;
}

/** It's on, there is something it hasn't taken, and it has taken nothing for three days (it runs nightly). */
export function copyLate(s: CopyState | null, now = Date.now()): boolean {
  return !!s?.on && !!s.last && s.seq > s.last.seq && now - s.last.at > 3 * 86_400_000;
}

/** The line under "Off-site copy". */
export function copySub(s: CopyState | null, now = Date.now()): string {
  if (!s?.on) return 'A nightly copy, kept away from your hub';
  if (!s.last) return 'On. Nothing copied yet.';
  if (copyLate(s, now)) return `Nothing copied since ${SHORT(new Date(s.last.at))}. Have a look.`;
  return `Last copy: ${relativeAgo(s.last.at, now)}`;
}

const KINDS: Array<[string, string, string]> = [
  ['item', 'task', 'tasks'],
  ['list', 'folder', 'folders'],
  ['note', 'note', 'notes'],
  ['photo', 'photo', 'photos'],
  ['tag', 'tag', 'tags'],
  ['idea', 'idea', 'ideas'],
];

/** "12 tasks, 1 folder and 2 notes": what a list of things is, counted by kind. What isn't a thing of its own (a tick in the history) isn't counted. */
export function countWords(entries: Array<{ t: string }>): string {
  const parts = KINDS.map(([t, one, many]) => {
    const n = entries.filter((e) => e.t === t).length;
    return n ? `${n} ${n === 1 ? one : many}` : '';
  }).filter(Boolean);
  if (!parts.length) return entries.length ? 'some history' : 'nothing';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** A few of their names, then how many more: "Passport · Gutters · and 9 more". */
export function someNames(entries: Array<{ t: string; name: string }>, max = 5): string {
  const named = entries.filter((e) => (e.t === 'item' || e.t === 'list' || e.t === 'note') && e.name.trim());
  const shown = named.slice(0, max).map((e) => (e.name.length > 40 ? `${e.name.slice(0, 39)}…` : e.name));
  const more = named.length - shown.length;
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join(' · ');
}
