import type { Hub } from '../../core/hub';
import { taskKey } from '../../core/keys';
import { pinInTab, tabLabel } from '../tabs';
import { haptic } from '../ui/haptics';
import type { ToastOpts } from '../ui/overlays';
import { tabRest, type TabRest } from '../ui/tabRest';

/** Watch a drag for a rest on a tab of the bar (ui/tabRest.ts), named as the bar names it. */
export const restOnTabs = (hub: Hub): TabRest => tabRest((k) => tabLabel(hub, k));

/** A task let go on a tab it rested on: pinned inside it, with Undo (a full tab says so). */
export function pinDropped(hub: Hub, toast: (message: string, opts?: ToastOpts) => void, tab: string, itemId: string): void {
  const name = tabLabel(hub, tab);
  const undo = pinInTab(hub, tab, taskKey(itemId));
  if (!undo) {
    haptic('warn');
    toast(`${name} is full`);
    return;
  }
  haptic('success');
  toast(`Pinned in ${name}`, { undo });
}
