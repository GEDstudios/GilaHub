import { describe, expect, it } from 'vitest';
import { lastPushText } from '../../src/app/labels';

const T = Date.UTC(2026, 10, 28, 14, 2);

describe('what became of the last notification', () => {
  it('says nothing when nothing is known', () => {
    expect(lastPushText(null, true)).toBeNull();
    expect(lastPushText({ on: true, last: null, here: null }, true)).toBeNull();
  });
  it('showed here', () => {
    expect(lastPushText({ on: true, last: { at: T, status: 201 }, here: { at: T + 900, shown: true } }, true, T + 5000)).toMatch(/^The last one showed /);
  });
  it('the hub sent it and the phone never got it', () => {
    expect(lastPushText({ on: true, last: { at: T, status: 201 }, here: { at: T - 3600_000, shown: true } }, true, T)).toMatch(/hasn’t arrived here$/);
    expect(lastPushText({ on: true, last: { at: T, status: 201 }, here: null }, true, T)).toMatch(/hasn’t arrived here$/);
  });
  it('the push service turned it away', () => {
    expect(lastPushText({ on: false, last: { at: T, status: 410 }, here: null }, true, T)).toMatch(/turned away.*\(410\)/);
    expect(lastPushText({ on: true, last: { at: T, status: 400, why: 'BadTtl' }, here: null }, true, T)).toMatch(/\(400 BadTtl\)/);
  });
  it('came, and could not be read or shown', () => {
    expect(lastPushText({ on: true, last: { at: T, status: 201 }, here: { at: T, shown: true, why: 'unread' } }, true, T)).toMatch(/couldn’t be read here$/);
    expect(lastPushText({ on: true, last: { at: T, status: 201 }, here: { at: T, shown: false } }, true, T)).toMatch(/couldn’t be shown$/);
  });
});
