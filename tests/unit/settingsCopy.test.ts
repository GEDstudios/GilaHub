import { describe, expect, it } from 'vitest';
import { backupSub, copyLate, copySub, countWords, needsBackup, someNames, syncLabel, syncTitle, togetherSince, usSentence } from '../../src/app/settingsCopy';

describe('Settings copy', () => {
  const now = new Date(2026, 10, 25, 12).getTime();

  it('the card says who we are and since when', () => {
    expect(usSentence(null, now)).toBe('Just you for now.');
    expect(usSentence({ name: 'Hila', createdAt: new Date(2026, 10, 2).getTime() }, now)).toBe('You and Hila · together since November');
    expect(togetherSince(new Date(2025, 2, 9).getTime(), now)).toBe('March 2025');
  });

  it('the sync pill', () => {
    expect(syncLabel('synced')).toBe('Synced');
    expect(syncLabel('connecting')).toBe('Syncing…');
    expect(syncLabel('local')).toBe('This phone');
    expect(syncLabel('local', true)).toBe('This device');
    expect(syncLabel('offline')).toBe('Offline');
  });

  it('backups: when the last one was, and when to nudge', () => {
    expect(backupSub(null, now)).toBe('Not yet');
    expect(backupSub(now - 12 * 86_400_000, now)).toBe('Last one: 2 wk ago');
    expect(backupSub(now - 3 * 86_400_000, now)).toBe('Last one: 3 days ago');
    expect(needsBackup(null, now)).toBe(true);
    expect(needsBackup(now - 3 * 86_400_000, now)).toBe(false);
    expect(needsBackup(now - 8 * 86_400_000, now)).toBe(true);
  });

  it('give the sync dot a human title everywhere', () => {
    expect(syncTitle('synced')).toBe('Synced');
    expect(syncTitle('local')).toBe('On this device only');
    expect(syncTitle('offline')).toBe('Offline · saved on this device');
    expect(syncTitle('connecting')).toBe('Syncing');
    expect(syncTitle('syncing')).toBe('Syncing');
  });

  it('the off-site copy says when it last ran, and when it has stopped', () => {
    const day = 86_400_000;
    expect(copySub(null, now)).toBe('A nightly copy, kept away from your hub');
    expect(copySub({ on: false, last: null, seq: 9 }, now)).toBe('A nightly copy, kept away from your hub');
    expect(copySub({ on: true, last: null, seq: 9 }, now)).toBe('On. Nothing copied yet.');
    expect(copySub({ on: true, last: { at: now - 3600_000, seq: 9 }, seq: 12 }, now)).toMatch(/^Last copy: /);
    // Quiet for days with nothing new to take: fine. With something new: say so.
    expect(copyLate({ on: true, last: { at: now - 9 * day, seq: 9 }, seq: 9 }, now)).toBe(false);
    expect(copyLate({ on: true, last: { at: now - 9 * day, seq: 9 }, seq: 12 }, now)).toBe(true);
    expect(copySub({ on: true, last: { at: now - 9 * day, seq: 9 }, seq: 12 }, now)).toBe('Nothing copied since Nov 16. Have a look.');
  });

  it('what going back would touch, in words', () => {
    const things = [
      { t: 'item', name: 'Renew passports' },
      { t: 'item', name: 'Book the vet' },
      { t: 'list', name: 'Home' },
      { t: 'log', name: '' },
    ];
    expect(countWords(things)).toBe('2 tasks and 1 folder');
    expect(countWords([...things, { t: 'note', name: 'x' }])).toBe('2 tasks, 1 folder and 1 note');
    expect(countWords([{ t: 'log' }])).toBe('some history');
    expect(someNames(things, 2)).toBe('Renew passports · Book the vet · and 1 more');
  });
});
