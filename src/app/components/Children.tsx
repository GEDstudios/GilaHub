import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '../../core/model';
import { useHub } from '../context';
import { haptic } from '../ui/haptics';
import { useOverlays } from '../ui/overlays';
import { movedTo } from './TemplateAsk';
import { useOnce } from '../ui/useOnce';
import { Icon } from '../ui/Icon';
import { Sortable, type Outside, type Point } from '../ui/Sortable';
import { DIST } from '../ui/tokens';
import type { ChipKind } from '../ui/dragOut';
import { dropMarks, type Landing } from '../ui/dropMark';
import { dweller, folderAt, placer, unfoldTo } from '../outline';
import { pinDropped, restOnTabs } from './pinDrop';
import { taskKey } from '../../core/keys';
import { tabAt } from '../ui/tabRest';
import { SettleContext, useSettle } from '../ui/useSettle';
import { ItemRow, SortableItemRow } from './ItemRow';
import { Disclosure, DropChip, PullHint } from '../ui/primitives';
import { G } from '../ui/glyphs';
import { isTouch } from '../ui/pointer';

/** A number that bumps when it goes up. */
function Count({ n }: { n: number }) {
  const prev = useRef(n);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (n > prev.current) setBump((b) => b + 1);
    prev.current = n;
  }, [n]);
  return (
    <span key={bump} className={bump ? 'bump' : undefined}>
      {n}
    </span>
  );
}

/** A step of the path above at the hand: a folder (out on its own there) or a task further up (under it). */
function stepAt(p: Point): { el: HTMLElement; list?: string; item?: string } | null {
  for (const e of document.elementsFromPoint(p.x, p.y)) {
    const t = e.closest<HTMLElement>('.crumbs [data-drop-list], .crumbs [data-drop-item]');
    if (t) return { el: t, list: t.dataset.dropList, item: t.dataset.dropItem };
  }
  return null;
}

type Lift = Landing & { kind: ChipKind; listId?: string; parentId: string | null; before?: string | null; unfold?: string };

/**
 * A subtask on its task's page, held: besides reordering among its sisters (the list's own drag),
 *   among a sister's unfolded subtasks, onto a sister's middle,   under that one, right where the
 *   or pulled right                                               gap opens (outline.ts)
 *   pulled left                                                   out: a task of its own, right
 *                                                                 after this one (its step of the
 *                                                                 path darkens: that's where)
 *   onto a step of the path                                       a task of its own in that folder,
 *                                                                 or under that task further up
 *   onto a folder's tab in the bar                                a task of its own in that folder
 * The chip in the hand says which (`kind`).
 */
function useLiftOut(parentId: string | null, onKind: (k: ChipKind) => void): Outside | undefined {
  const hub = useHub();
  const overlays = useOverlays();
  return useMemo(() => {
    if (!parentId) return undefined;
    const mark = dropMarks();
    const dwell = dweller();
    // Rested on a tab of the bar: pinned inside it.
    const rest = restOnTabs(hub);
    const place = placer(hub, { among: false });
    // Where the hand was when the drag began (the first aim after a lift), for "pulled right / left".
    let liftX: number | null = null;
    let lifted: string | null = null;
    let kind: ChipKind | null = null;
    let aimed: Lift | null = null;
    const targetAt = (p: Point): Lift | null => {
      const step = stepAt(p);
      if (step) return { into: step.el, kind: step.item ? 'subtask' : 'move', listId: step.list, parentId: step.item ?? null };
      // A folder's tab in the bar: a task of its own in that folder.
      const folder = folderAt(p);
      if (folder) return { into: folder.el, kind: 'move', listId: folder.listId, parentId: null };
      const task = hub.item(parentId);
      if (task && liftX !== null && liftX - p.x > DIST.nest) {
        const sis = hub.siblings(task.listId, task.parentId ?? null);
        const where = task.parentId ? `.crumbs [data-drop-item="${task.parentId}"]` : `.crumbs [data-drop-list="${task.listId}"]`;
        return {
          into: document.querySelector<HTMLElement>(where),
          kind: 'move',
          listId: task.listId,
          parentId: task.parentId ?? null,
          before: sis[sis.findIndex((x) => x.id === task.id) + 1]?.id ?? null,
        };
      }
      const item = hub.item(lifted);
      if (!item) return null;
      const pl = place(item, p, liftX ?? p.x);
      if (pl === 'keep') return aimed;
      return pl ? { into: pl.into, gap: pl.gap, kind: 'subtask', listId: pl.listId, parentId: pl.parentId, before: pl.before, unfold: pl.unfold } : null;
    };
    return {
      lift: (id) => {
        lifted = id;
        liftX = null;
        aimed = null;
      },
      hit: (p) => {
        if (liftX === null) liftX = p.x;
        aimed = targetAt(p);
        return !!aimed || !!tabAt(p);
      },
      aim: (p) => {
        const t = p ? aimed : null;
        mark(t);
        dwell.at(t?.unfold);
        rest.at(p);
        // (Here, in the frame loop, not in hit: that runs while the list renders.)
        if (t && t.kind !== kind) onKind((kind = t.kind));
      },
      drop: (id) => {
        const t = aimed;
        mark(null);
        dwell.stop();
        const tab = rest.taken();
        if (tab && hub.item(id)) return pinDropped(hub, overlays.toast, tab, taskKey(id));
        const item = hub.item(id);
        if (!t || !item) return;
        const was = { listId: item.listId, parentId: item.parentId ?? null };
        const to = { listId: t.parentId ? (hub.item(t.parentId)?.listId ?? item.listId) : (t.listId ?? item.listId), parentId: t.parentId, before: t.before ?? undefined };
        hub.move(id, to);
        unfoldTo(t.gap ? t.parentId : null);
        haptic('success');
        const where = to.parentId ? `under “${hub.item(to.parentId)?.title ?? 'it'}”` : `its own task in ${hub.list(to.listId)?.name ?? 'there'}`;
        movedTo(hub, overlays, id, was.listId, to.parentId ? was.listId : to.listId, `${item.title}: ${where}`, () => hub.move(id, was));
      },
      end: () => {
        mark(null);
        dwell.stop();
        rest.stop();
        lifted = null;
        liftX = null;
        kind = null;
        aimed = null;
      },
    };
  }, [hub, overlays, parentId, onKind]);
}

/**
 * Open items (hold to reorder), then the add row, then a collapsible Done group.
 * Ticked rows settle before they leave.
 */
export function Children({
  listId,
  parentId,
  readonly,
}: {
  listId: string;
  parentId: string | null;
  readonly?: boolean;
}) {
  const hub = useHub();
  const settle = useSettle<Item>();
  // (A task's subtasks in Ongoing are in its Ongoing card above, until they're cleared from it.)
  const all = hub.siblings(listId, parentId).filter((i) => !parentId || !i.ongoingAt);
  const open = all.filter((i) => !i.done);
  const done = all.filter((i) => i.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const rows = settle.view('open', open);
  const doneRows = settle.view('done', done);
  const [coach, coached] = useOnce('reorder', !readonly && open.length >= 3);
  const [chip, setChip] = useState<ChipKind>('move');
  const liftOut = useLiftOut(readonly ? null : parentId, setChip);

  const onMove = (next: string[], id: string) => {
    const at = next.indexOf(id);
    hub.reorder(id, next[at - 1] ?? null, next[at + 1] ?? null);
  };

  return (
    <SettleContext.Provider value={settle}>
      {readonly ? (
        <ul className="rows">
          {rows.map(({ row, settling }) => (
            <ItemRow key={row.id} item={row} settling={settling} />
          ))}
        </ul>
      ) : (
        <Sortable
          ids={open.map((i) => i.id)}
          onMove={onMove}
          onLift={coached}
          outside={liftOut}
          hint={liftOut && open.length > 1 ? <PullHint /> : undefined}
          // With the path to drop on, the row may leave its list's edges.
          bounds={liftOut ? 'none' : undefined}
          label={(id) => hub.item(id)?.title ?? ''}
          renderOverlay={(id, { outside }) => {
            const item = hub.item(id);
            // Over where it goes in: a small chip saying how (under a task, or out on its own).
            if (item && outside)
              return <DropChip label={item.title} nesting={chip === 'subtask'} />;
            return item ? (
              <ul className="rows">
                <ItemRow item={item} />
              </ul>
            ) : null;
          }}
        >
          <ul className="rows">
            {rows.map(({ row, settling }) => (
              <SortableItemRow key={row.id} item={row} settling={settling} />
            ))}
          </ul>
        </Sortable>
      )}
      {coach ? (
        <p className="coach">
          <Icon name={G.holdHint} className="icon--sm" />
          {isTouch() ? 'Hold any row to reorder' : 'Drag any row to reorder'}
        </p>
      ) : null}
      {doneRows.length ? (
        <Disclosure title="Done" count={<Count n={doneRows.length} />}>
          <ul className="rows">
            {doneRows.map(({ row }) => (
              <ItemRow key={row.id} item={row} />
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </SettleContext.Provider>
  );
}
