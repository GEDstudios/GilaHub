import { useHub, useSync } from '../context';
import { navigate } from '../router';
import { Avatar } from '../ui/primitives';
import { syncTitle } from '../settingsCopy';

/**
 * My avatar with a quiet sync dot; opens Settings. In the corner of Today and Folders; `page`:
 * at the end of the header of a page with Back, so Settings is one tap from anywhere (a computer
 * has it in the top bar).
 */
export function SyncBadge({ page }: { page?: boolean }) {
  const hub = useHub();
  const { status } = useSync();
  const me = hub.me();
  const label = syncTitle(status);
  return (
    <button type="button" className={`me${page ? ' me--page' : ''}`} onClick={() => navigate({ name: 'settings' })} aria-label={`Settings · ${label}`} title={label}>
      <Avatar member={me} size="md" />
      <span className={`syncdot syncdot--${status}`} />
    </button>
  );
}

/** Just the dot, for places that are already a button. */
export function SyncDot() {
  const { status } = useSync();
  return <span className={`syncdot syncdot--${status}`} style={{ marginLeft: 'auto' }} title={syncTitle(status)} />;
}
