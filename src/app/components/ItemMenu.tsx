import { useEffect, useRef, useState } from 'react';
import type { Hub } from '../../core/hub';
import type { Item } from '../../core/model';
import { useHub } from '../context';
import { putBack } from '../putBack';
import { back, currentPath, href, navigate } from '../router';
import { G } from '../ui/glyphs';
import { Sheet, useOverlays } from '../ui/overlays';
import { Choices, GlyphButton, TextButton } from '../ui/primitives';
import { ActionSheet, colorName, OptRow, TaskSwatches } from './pickers';
import { PlaceTree } from './PlaceTree';
import { usePastePhotos } from './Photos';
import { TaskSettings } from './TaskSettings';
import { movedTo } from './TemplateAsk';

/**
 * A task's "…" and the sheets it opens: where it lives (move it, or have it in other places
 * too), a duplicate, delete. It stands on its own (give it the task), so it opens from the task's
 * page and from its row anywhere (three dots, or a right click). From a row it also has
 * everything the task is set to (`settings`), which its page already shows.
 */

/** Where a task (or one of its copies) is, in a word: the task it's under, else its folder. */
const placeOf = (hub: Hub, i: Item): string => (i.parentId && hub.item(i.parentId)?.title) || hub.list(i.listId)?.name || 'there';

/** "Also in Home shopping", "Also in 3 places", or the invitation: "Also in…". */
export function alsoLabel(hub: Hub, item: Item): string {
  const copies = hub.copies(item);
  return !copies.length ? 'Also in…' : copies.length === 1 ? `Also in ${placeOf(hub, copies[0])}` : `Also in ${copies.length} places`;
}

/** I'm on this task's own page (what's done to it there may have to leave the page). */
const onItsPage = (id: string) => currentPath() === href({ name: 'item', id });

export function ItemMenu({ id, settings, onClose }: { id: string; settings?: boolean; onClose: () => void }) {
  const hub = useHub();
  const { toast, openSheet } = useOverlays();
  const item = hub.item(id);
  // What's set here is set at once, several things in one go; closing it says so, with one Undo
  // for all of it (its page asks "Keep your changes?" instead).
  const [changes] = useState(() => putBack(hub, id));
  const say = useRef(toast);
  say.current = toast;
  useEffect(
    () => () => {
      const undo = changes.undo();
      if (undo) say.current(`Changed “${hub.item(id)?.title || 'Untitled'}”`, { undo });
    },
    [changes, hub, id],
  );
  usePastePhotos(`item:${id}`, !!item && hub.canEdit(item));
  if (!item) return null;
  return (
    <ActionSheet
      title={item.title || 'More'}
      onClose={onClose}
      // Everything it's set to, and its colour: a task or a subtask is changed from its row,
      // without going in.
      head={
        <>
          {settings ? <TaskSettings id={id} menu write={changes.write} /> : null}
          <TaskSwatches
            value={item.color}
            onChange={(color) => {
              onClose();
              toast(color ? `Color: ${colorName(color)}` : 'No color of its own', { ms: 2200, undo: hub.updateItem(id, { color }) });
            }}
          />
        </>
      }
      actions={[
        { icon: G.move, title: 'Move to…', run: () => openSheet((close) => <MoveSheet id={id} from={null} onClose={close} />) },
        { icon: G.linked, title: alsoLabel(hub, item), run: () => openSheet((close) => <AlsoSheet id={id} onClose={close} />) },
        {
          icon: G.move,
          title: 'Make it its own task',
          sub: `Out from under “${hub.item(item.parentId)?.title ?? 'its task'}”, in ${hub.list(item.listId)?.name ?? 'its folder'}`,
          hidden: !item.parentId,
          run: () => {
            const was = { listId: item.listId, parentId: item.parentId ?? null };
            hub.move(id, { listId: item.listId, parentId: null });
            toast(`“${item.title}” is its own task`, { undo: () => hub.move(id, was) });
          },
        },
        { icon: G.copy, title: 'Duplicate…', run: () => openSheet((close) => <MoveSheet id={id} from={null} copy onClose={close} />) },
        {
          icon: G.delete,
          title: 'Delete',
          danger: true,
          run: () => {
            const undo = hub.delete(id);
            // From its own page: up to what held it.
            if (onItsPage(id)) back(item.parentId ? { name: 'item', id: item.parentId } : { name: 'list', id: item.listId });
            toast(`Deleted “${item.title}”`, { undo });
          },
        },
      ]}
    />
  );
}

/**
 * The places one thing lives, and another to add: each can be gone to, or taken out of (this
 * one too: then the task stays in the others). Ticked or renamed in one, it is in all.
 */
export function AlsoSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const hub = useHub();
  const { toast } = useOverlays();
  const item = hub.item(id);
  if (!item) return null;
  const copies = hub.copies(item);
  const out = (c: Item) => {
    const where = placeOf(hub, c);
    const undo = hub.removeCopy(c.id);
    // Out of here: this copy goes, and the one in another place opens instead.
    if (c.id === id) {
      onClose();
      if (onItsPage(id)) navigate({ name: 'item', id: copies[0].id }, { replace: true });
    }
    toast(`Taken out of ${where}`, { undo });
  };
  return (
    <Sheet onClose={onClose} title={copies.length ? 'Where it lives' : 'Also in…'}>
      {copies.length ? (
        <>
          <div className="group">
            {[item, ...copies].map((c) => (
              <div key={c.id} className="optrow__split">
                <OptRow
                  icon={G.linked}
                  title={placeOf(hub, c)}
                  sub={c.id === id ? 'Here' : hub.list(c.listId)?.name !== placeOf(hub, c) ? hub.list(c.listId)?.name : undefined}
                  chev={c.id !== id}
                  onClick={
                    c.id === id
                      ? undefined
                      : () => {
                          onClose();
                          navigate({ name: 'item', id: c.parentId ?? c.id });
                        }
                  }
                />
                <GlyphButton icon={G.close} label={`Take it out of ${placeOf(hub, c)}`} onClick={() => out(c)} />
              </div>
            ))}
          </div>
          <p className="sheet__lede also__more">And in…</p>
        </>
      ) : null}
      <PlaceTree
        tasks
        excludeItem={id}
        disabled={(p) => [item, ...copies].some((c) => c.listId === p.listId && (c.parentId ?? null) === (p.parentId ?? null))}
        hint={(p) => ([item, ...copies].some((c) => c.listId === p.listId && (c.parentId ?? null) === (p.parentId ?? null)) ? 'it’s here' : null)}
        onPick={(p) => {
          if (!p) return;
          const other = hub.alsoIn(id, p.listId, p.parentId);
          const it = other ? hub.item(other) : undefined;
          if (it) toast(`${it.title} is in ${placeOf(hub, it)} too`, { undo: () => void hub.removeCopy(it.id) });
          onClose();
        }}
      />
    </Sheet>
  );
}

/**
 * Where it lives, open from its path: the folders (and their tasks and subtasks, opened down
 * to where it is now). Tap a new place, then say yes to "Move to …?". Undo is on the toast.
 * `copy`: the same question for a duplicate. It starts on where the task is, so "Duplicate" is
 * one tap for a copy right next to it; another place can be picked first.
 */
export function MoveSheet({ id, from, copy, onClose }: { id: string; from: string | null; copy?: boolean; onClose: () => void }) {
  const hub = useHub();
  const overlays = useOverlays();
  const item = hub.item(id);
  const [to, setTo] = useState<{ listId: string; parentId: string | null } | null>(() => (copy && item ? { listId: item.listId, parentId: item.parentId ?? null } : null));
  if (!item) return null;
  // Opened from the start: the folders down to where it is, then its tasks.
  const fromName = from ? (hub.list(from)?.name ?? hub.item(from)?.title) : null;
  const name = (p: { listId: string; parentId: string | null }) => {
    const l = hub.list(p.listId)?.name ?? '';
    const parent = p.parentId ? hub.item(p.parentId)?.title : null;
    return parent ? `“${parent}” in ${l}` : l;
  };
  const go = () => {
    if (!to) return;
    const was = { listId: item.listId, parentId: item.parentId ?? null };
    if (copy) {
      const nid = hub.duplicate(id, to);
      onClose();
      if (!nid) return;
      const here = to.listId === was.listId && to.parentId === was.parentId;
      navigate({ name: 'item', id: nid }, { replace: true });
      overlays.toast(here ? 'Duplicated' : `Duplicated to ${name(to)}`, {
        undo: () => {
          hub.delete(nid);
          navigate({ name: 'item', id }, { replace: true });
        },
      });
      return;
    }
    hub.move(id, to);
    onClose();
    movedTo(hub, overlays, id, was.listId, to.parentId ? was.listId : to.listId, `Moved to ${name(to)}`, () => hub.move(id, was));
  };
  return (
    <Sheet onClose={onClose} title={copy ? 'Where the copy goes' : 'Where it lives'}>
      {!copy && from && fromName ? (
        <p className="editlink move__open">
          <TextButton
            iconAfter={G.continue}
            onClick={() => {
              onClose();
              navigate(hub.list(from) ? { name: 'list', id: from } : { name: 'item', id: from });
            }}
          >
            Open {fromName}
          </TextButton>
        </p>
      ) : null}
      <PlaceTree
        tasks
        excludeItem={id}
        // A copy can go right where the task is (picked from the start); a move can't.
        {...(copy ? { value: to } : { current: { listId: item.listId, parentId: item.parentId ?? null } })}
        offer={(l) => !l.owner || l.owner === hub.meId || l.visibility === 'visible'}
        onPick={(p) => p && setTo(p)}
      />
      {to ? (
        <div className="moveask" role="alertdialog" aria-label={`${copy ? 'Duplicate in' : 'Move to'} ${name(to)}?`}>
          <p dir="auto">
            {copy ? 'A copy in' : 'Move to'} <strong>{name(to)}</strong>?
          </p>
          <Choices
            row
            choices={[
              { label: 'Cancel', quiet: true, run: copy ? onClose : () => setTo(null) },
              { label: copy ? 'Duplicate' : 'Move', run: go },
            ]}
          />
        </div>
      ) : null}
    </Sheet>
  );
}
