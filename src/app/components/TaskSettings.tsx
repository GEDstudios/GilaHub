import { useEffect } from 'react';
import { addDays, humanDate, today as todayStr } from '../../core/dates';
import type { Hub } from '../../core/hub';
import { isStocked, type Item } from '../../core/model';
import { isFlexible } from '../../smart/recurrence';
import { useHub, useRt } from '../context';
import type { Draft } from '../draft';
import { isHighlight, setHighlight } from '../highlights';
import { notifyAsked, setUpReminders } from '../notify';
import { allowedVis, itemVisChoice, setItemVis } from '../privacy';
import { freshAgain, useLater } from '../tick';
import { usePrefs } from '../usePrefs';
import { G } from '../ui/glyphs';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { useOverlays } from '../ui/overlays';
import { GlyphButton, lineVars } from '../ui/primitives';
import { InlineEditor } from './InlineEditor';
import { addPhotoTo } from './Photos';
import { TaskSwatches } from './pickers';
import { STOCK_START, StockSteppers, stockTone, useStockSet } from './StockCount';
import { TagMark, TagPicker, tagsLabel } from './Tags';

/**
 * Everything a task can be set to, as chips that open in place: on its own page, and in the "…"
 * menu of its row (`menu`), so nothing has to be opened to be changed. One component, so a
 * setting added to one is in the other.
 */

/** How a change is made: as it is, or through whoever keeps an Undo for it (putBack.ts). */
type Write = (change: () => void) => void;
const straight: Write = (change) => change();

/** A task as the chips read it. */
export const draftOf = (hub: Hub, item: Item): Draft => ({
  due: item.due ?? null,
  dueTime: item.dueTime ?? null,
  repeat: item.repeat ?? null,
  remind: item.remind ?? null,
  nag: item.nag ?? null,
  assignee: item.assignee ?? null,
  urgent: !!item.urgent,
  visibility: itemVisChoice(hub, item),
  needsOk: !!item.needsOk,
});

/** Whether it's in my Highlights, and putting it in or out (with Undo). */
export function useHighlight(id: string): [boolean, (on: boolean) => void] {
  const { toast } = useOverlays();
  const on = isHighlight(id, usePrefs().quick);
  return [
    on,
    (next) => {
      const undo = setHighlight(id, next);
      toast(next ? 'In your Highlights, on Today' : 'Out of your Highlights', { undo });
    },
  ];
}

/**
 * Stock on a task: Have · Buy at · Urgent, each − n +. At or under "Buy at" it's one of its
 * folder's tasks (to buy); above it, it waits in the folder's "In stock". At or under "Urgent" it's
 * urgent (off: never). One quiet line under them says where it is now, and stops counting.
 * Opening it starts counting.
 */
function StockPanel({ id, write }: { id: string; write: Write }) {
  const hub = useHub();
  const item = hub.item(id);
  const on = item?.stock != null;
  const count = useStockSet(id);
  const set = (patch: Parameters<typeof count>[0]) => write(() => count(patch));
  // Opening it is starting it.
  useEffect(() => {
    if (item && item.stock == null) write(() => hub.setStock(id, STOCK_START));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!item || !on) return null;
  const folder = hub.list(item.listId)?.name ?? 'its folder';
  return (
    <>
      <StockSteppers value={{ stock: item.stock ?? 0, stockAddAt: item.stockAddAt ?? 1, stockUrgentAt: item.stockUrgentAt ?? null }} tone={stockTone(item)} onChange={set} />
      <div className="stockfoot">
        <span className="stockfoot__where">
          <Icon name={G.stock} className="icon--xs" />
          {isStocked(item) ? `In stock, in ${folder}` : `Time to buy: one of the tasks in ${folder}`}
        </span>
        <GlyphButton icon={G.close} className="stockfoot__stop" label="Stop counting" onClick={() => set({ stock: null })} />
      </div>
    </>
  );
}

/** More ways to finish a repeating thing: earlier, skip it, or pause it. */
function DonePanel({ id, close, write }: { id: string; close: () => void; write: Write }) {
  const hub = useHub();
  const { toast } = useOverlays();
  const later = useLater();
  const item = hub.item(id);
  const ref = todayStr();
  if (!item?.repeat) return null;
  /** Today says what every tick says; an earlier day says which day it counted for. */
  const done = (day: string, label: string | null) => {
    const undo = hub.completeRepeating(id, day);
    toast(label ?? freshAgain(hub, id), {
      undo,
    });
    close();
  };
  return (
    <div className="options">
      <button type="button" className="option" onClick={() => done(ref, null)}>
        Today
      </button>
      <button type="button" className="option" onClick={() => done(addDays(ref, -1), 'Counted for yesterday')}>
        Yesterday
      </button>
      <label className="option option--input">
        <Icon name={G.date} className="icon--sm" />
        <input
          type="date"
          max={ref}
          aria-label="Done on a day"
          onChange={(e) => e.target.value && done(e.target.value, `Counted for ${humanDate(e.target.value, ref)}`)}
        />
      </label>
      <button
        type="button"
        className="option"
        onClick={() => {
          later.run(item);
          close();
        }}
      >
        {isFlexible(item.repeat) ? 'Not today' : 'Skip this one'}
      </button>
      <button
        type="button"
        className="option"
        onClick={() => {
          write(() => hub.setPaused(id, !item.paused));
          close();
        }}
      >
        {item.paused ? 'Resume' : 'Pause'}
      </button>
    </div>
  );
}

export function TaskSettings({
  id,
  menu,
  write = straight,
}: {
  id: string;
  /**
   * In its row's "…" menu: every chip in sight (nothing behind the arrow), with what its page has
   * outside the chips (Highlights, a photo). Its colour isn't a chip there: the menu shows the dots.
   */
  menu?: boolean;
  write?: Write;
}) {
  const hub = useHub();
  const rt = useRt();
  const { toast } = useOverlays();
  const [inQuick, setQuick] = useHighlight(id);
  const item = hub.item(id);
  if (!item) return null;

  const partner = hub.partner();
  const draft = draftOf(hub, item);
  // My partner's thing can be theirs, ours or mine again, but hiding it from them isn't mine to do.
  // Every choice, whatever it is now: a task set to Hila's can be made Private (mine) straight away.
  const allowed = allowedVis(hub, hub.list(item.listId), hub.ancestors(item).at(-1));
  const photoN = hub.photosOf(`item:${id}`).length;

  // Its tags (what the words suggest is offered first), and on a shopping list how many.
  const tags = hub.tagsOf(item);
  const tl = tagsLabel(hub, tags);
  const suggest = hub.suggestTags(item.title, item.listId);

  const change = (p: Partial<Draft>) => {
    if ('visibility' in p && p.visibility && p.visibility !== draft.visibility) {
      if (p.visibility === 'private' && partner) toast(`This will disappear for ${partner.name}`);
      setItemVis(hub, id, p.visibility);
      return;
    }
    if ('assignee' in p) {
      hub.assign(id, p.assignee ?? null);
      const now = hub.item(id);
      if (now && hub.isRequest(p.assignee) && now.requestedBy === hub.meId && item.assignee !== p.assignee) {
        notifyAsked(rt, hub, now, p.assignee as string);
      }
      return;
    }
    if ('needsOk' in p) {
      hub.updateItem(id, { needsOk: !!p.needsOk });
      return;
    }
    if ('remind' in p && p.remind !== null && p.remind !== undefined) setUpReminders(rt, toast);
    const { visibility: _v, ...rest } = p;
    void _v;
    hub.updateItem(id, rest);
  };

  return (
    <InlineEditor
      extras={[
        ...(item.repeat
          ? [
              {
                key: 'done',
                label: 'Done…',
                icon: G.done,
                panel: (close: () => void) => <DonePanel id={id} close={close} write={write} />,
                // (Lit on its page to stay out from behind the arrow; in the menu nothing's behind it.)
                set: !menu,
              },
            ]
          : []),
        // (Kept stocked: while it's one to buy, or still in Ongoing from when it was.)
        ...((!item.done && !isStocked(item)) || item.ongoingAt
          ? [
              {
                key: 'ongoing',
                label: 'Ongoing',
                icon: G.ongoing,
                set: !!item.ongoingAt,
                toggle: () => {
                  haptic('select');
                  write(() => hub.setOngoing(id, !item.ongoingAt));
                },
              },
            ]
          : []),
        ...(!item.parentId
          ? [
              {
                key: 'stock',
                label: item.stock != null ? `${item.stock} in stock` : 'Stock',
                icon: G.stock,
                set: item.stock != null,
                panel: () => <StockPanel id={id} write={write} />,
              },
            ]
          : []),
        {
          key: 'tags',
          label: tl.label,
          icon: tl.lead ? undefined : G.tag,
          lead: tl.lead ? <TagMark icon={tl.lead} /> : undefined,
          set: tags.length > 0,
          panel: () => <TagPicker value={tags} onChange={(next) => write(() => hub.setTags(id, next))} suggested={[...suggest.auto, ...suggest.more]} />,
        },
        ...(menu
          ? [
              { key: 'star', label: inQuick ? 'In Highlights' : 'Highlight', icon: G.highlight, set: inQuick, toggle: () => setQuick(!inQuick) },
              {
                key: 'photo',
                label: photoN > 1 ? `${photoN} photos` : 'Photo',
                icon: G.photo,
                set: photoN > 0,
                toggle: () => void addPhotoTo(hub, toast, `item:${id}`),
              },
            ]
          : [
              // Its own colour: its row wherever it shows, and its card (white: none of its own).
              {
                key: 'color',
                label: 'Color',
                lead: <span className="echip__dot" style={lineVars(item.color ?? 'white')} />,
                set: !!item.color,
                panel: () => <TaskSwatches value={item.color} onChange={(color) => hub.updateItem(id, { color })} />,
              },
            ]),
      ]}
      more={menu ? 'all' : true}
      later={['who']}
      value={draft}
      onChange={(p) => write(() => change(p))}
      // First: when, urgent, who sees it; Who and the rest under the arrow.
      fields={(['when', 'repeat', 'remind', 'urgent', 'who', 'vis'] as const).filter(
        (f) => (f !== 'vis' || hub.canSetPrivacy(item)) && (f !== 'who' || hub.visibilityOf(item) !== 'private'),
      )}
      allowedVis={allowed}
      turn={item.turn}
      repeatFrom={item.repeat?.type === 'interval' ? item.repeat.from : 'schedule'}
    />
  );
}
