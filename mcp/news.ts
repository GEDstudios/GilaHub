import { Activity } from '../src/app/activity';
import { afterTick, notifyAbout, notifyAsked } from '../src/app/notify';
import { myName } from '../src/app/labels';
import type { Runtime } from '../src/app/runtime';
import type { Item } from '../src/core/model';
import type { Device } from './device';

/**
 * What my person hears when I do things, said by the app's own code, so a change Claude makes
 * reaches their phone as one I make in the app would: "Guy asks" when something is asked of them,
 * "Guy did it" when their ask is done (and "OK?" when it waits for theirs), "not yet" when it's sent
 * back, and what I add and tick off ("Guy added 3 to Shopping"), gathered as the app gathers them.
 */
export interface News {
  /** `id` was just made or changed into an ask of `to`. */
  asked(id: string, to: string | null | undefined): void;
  /** `id` was just ticked. */
  ticked(id: string): void;
  /** `item` (as it was) was just sent back to whoever did it. */
  sentBack(item: Item): void;
  /** Say what's waiting now (the process is ending). */
  flush(): Promise<void>;
}

export function news(d: Device): News {
  const rt = { relay: true, session: d.session, persistence: d.persistence, hub: d.hub, store: d.store } as unknown as Runtime;
  const activity = new Activity(rt).start();
  return {
    asked: (id, to) => {
      const it = d.hub.item(id);
      if (it && d.hub.isRequest(to ?? null) && it.requestedBy === d.hub.meId) notifyAsked(rt, d.hub, it, to);
    },
    ticked: (id) => void afterTick(rt, d.hub, id),
    sentBack: (item) => notifyAbout(rt, d.hub, item, item.submittedBy, `${myName(d.hub)}: not yet`, item.title, { kind: 'back' }),
    flush: () => activity.flush(),
  };
}
