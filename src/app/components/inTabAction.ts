import type { Hub } from '../../core/hub';
import type { ToastOpts } from '../ui/overlays';
import { G } from '../ui/glyphs';
import { holdingLabel, inTabsOf, toggleInTab } from '../tabs';
import type { Action } from './pickers';

/**
 * A "…" row for a task or a folder: keep it inside the bar's tab that holds it (tabs.ts), or
 * take it out. Its line says where to find it: hold that tab.
 */
export function inTabAction(hub: Hub, key: string, toast: (message: string, opts?: ToastOpts) => void): Action {
  const tab = holdingLabel(hub, key);
  const on = inTabsOf(hub).includes(key);
  return {
    icon: G.pinToBar,
    title: on ? 'Take out of the bar' : 'Pin to the bar',
    sub: `Hold ${tab} in the bar to find it`,
    run: () => {
      const r = toggleInTab(hub, key);
      toast(r.on ? `Pinned in ${tab}` : `Taken out of ${tab}`, { undo: r.undo });
    },
  };
}
