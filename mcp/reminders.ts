import { ReminderSync } from '../src/app/reminders';
import type { Runtime } from '../src/app/runtime';
import type { Device } from './device';

/**
 * Reminders for what Claude changes, put on the relay from here, so they come on time without
 * either app being opened. The app's own reconciler (the same reminders, the same ids, sealed the
 * same way), given this device instead of a page: a phone that runs it later finds them already set.
 */
export function reminderSync(d: Device): ReminderSync {
  const rt = { relay: true, session: d.session, persistence: d.persistence, hub: d.hub, store: d.store } as unknown as Runtime;
  return new ReminderSync(rt);
}
