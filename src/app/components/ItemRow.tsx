import { useDragOut, type ChipKind } from '../ui/dragOut';
import { dropMarks, openGap } from '../ui/dropMark';
import { dweller, folderAt, placer, unfoldTo, type Placement } from '../outline';
import { pinDropped, restOnTabs } from './pinDrop';
import { taskKey } from '../../core/keys';
import { onRightClick } from '../menus';
import { ItemMenu } from './ItemMenu';
import { movedTo } from './TemplateAsk';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { humanTime, sinceDate, weekdayName } from '../../core/dates';
import { isStocked, type Item } from '../../core/model';
import { describeRule } from '../../smart/recurrence';
import { useHub } from '../context';
import { getPrefs, setPrefs, use24h } from '../prefs';
import { usePrefs } from '../usePrefs';
import { haptic } from '../ui/haptics';
import { navigate } from '../router';
import { StockCount } from './StockCount';
import { Icon } from '../ui/Icon';
import { useOverlays } from '../ui/overlays';
import { ticksAway, useTick } from '../tick';
import { doerOf, requestState, visTagFor } from '../privacy';
import { Avatar, Check, colorOf, GlyphButton, ListBullet } from '../ui/primitives';
import { AutoTitle, caretAt } from '../ui/AutoTitle';
import { tapTwice } from '../ui/twice';
import { pressedByMouse, useMouse } from '../ui/pointer';
import { isIOS } from '../runtime';
import { WRITE_WAIT_MS } from '../ui/tokens';
import { ReqTag, UrgentTag, VisTag } from './RowTags';
import { useFresh } from '../ui/fresh';
import { SettleContext, useSettle, useSettleHold } from '../ui/useSettle';
import { useSortableItem } from '../ui/Sortable';
import { useSwipe } from '../ui/swipe';
import { TagPills } from './Tags';
import { stepProgress, todayRef } from '../views';
import { whenText } from '../labels';
import { G } from '../ui/glyphs';

function dueLabel(item: Item, ref: string, h24: boolean): { text: string; soft: boolean } | null {
  if (!item.due) return null;
  const time = item.dueTime ? humanTime(item.dueTime, h24) : '';
  if (item.due < ref) return { text: sinceDate(item.due, ref), soft: true };
  if (item.due === ref) return time ? { text: time, soft: false } : null;
  return { text: whenText(item.due, item.dueTime, ref, h24), soft: false };
}

/** Who does it, for a row's avatar (see doerOf): never the owner, never someone asked. */
function useDoer(item: Item) {
  return doerOf(useHub(), item);
}

interface ItemRowProps {
  item: Item;
  showList?: boolean;
  /** The tag its group already says (By tag): not again on the row. */
  skipTag?: string | null;
  /** Drawn in the Urgent card: no Urgent tag needed. */
  inUrgent?: boolean;
  /** Just added or marked urgent by my partner: it glows a moment. */
  flash?: boolean;
  /** 'time': under a day's own heading, only the time. */
  dateMode?: 'full' | 'time' | 'none';
  /** Under the text, e.g. OK / Not yet (RequestActions className="row__acts"). */
  below?: ReactNode;
  /** Just ticked: drawn checked while it strikes through and folds away (useSettle). */
  settling?: boolean;
  liRef?: Ref<HTMLLIElement>;
  liStyle?: CSSProperties;
  liClass?: string;
  dragProps?: Record<string, unknown>;
  /** A subtask unfolded under its task: held, it can be dragged anywhere in the list. */
  nested?: boolean;
  /** Among what a search found: a tap goes to it (everywhere else a tap writes its name, and a second goes in). */
  tapOpens?: boolean;
  /** Its folder's name goes to the folder (off on Today: there it's only words). */
  listLink?: boolean;
  /** In the Ongoing card (no "Ongoing" mark: it's where it says). */
  inTray?: boolean;
  /** The task whose page this is: a subtask under it needn't say so. */
  pageTask?: string;
}

/** Under a name being written: the way in is a second tap (a click, with a mouse). Mounted only then. */
function EnterHint() {
  const mouse = useMouse();
  return (
    <span className="row__hint" aria-hidden="true">
      {mouse ? 'Double-click' : 'Double-tap'} to enter
    </span>
  );
}

export const ItemRow = memo(function ItemRow({
  item,
  showList,
  skipTag,
  inUrgent,
  flash,
  dateMode = 'full',
  below,
  settling,
  liRef,
  liStyle,
  liClass,
  dragProps,
  nested,
  tapOpens,
  listLink = true,
  inTray,
  pageTask,
}: ItemRowProps) {
  const hub = useHub();
  const prefs = usePrefs();
  const { toast } = useOverlays();
  const list = hub.list(item.listId);
  const ref = todayRef();
  const canTick = hub.canEdit(item);
  const steps = stepProgress(hub, item.id);
  const doer = useDoer(item);
  const req = requestState(hub, item);
  const vis = visTagFor(hub, item);
  const due = dateMode === 'full' ? dueLabel(item, ref, use24h(prefs)) : dateMode === 'time' && item.dueTime ? { text: humanTime(item.dueTime, use24h(prefs)), soft: false } : null;
  const readonly = !hub.canEdit(item);
  const tick = useTick();
  const hold = useSettleHold();
  const fresh = useFresh(item.id);
  // The owner never shows as an avatar (the privacy tag says whose); my own avatar only where it tells something.
  const avatar = doer && (list?.visibility === 'shared' || doer.id !== list?.owner) ? doer : undefined;

  const onToggle = () => {
    if (!canTick) {
      toast(`That one is ${hub.member(hub.ownerOf(item))?.name ?? 'theirs'}’s to tick off.`);
      return;
    }
    // Taking back a "did it" just un-ticks: no strike-and-fold.
    if (ticksAway(hub, item)) hold?.(item.id);
    tick(item);
  };

  const twin = hub.linked(item);
  const tags = hub.tagsOf(item).filter((t) => t !== skipTag);

  // Swipe right: it's ongoing (I'm doing it now), a task or a subtask (unfolded under its task
  // too). Swipe left, wherever it shows as ongoing (its card, or under its task): not now.
  // (A kept-stocked thing too, while it's one to buy: stocked up, it isn't a task.)
  const bought = isStocked(item);
  const canGo = !item.done && !settling && !bought && hub.canEdit(item);
  const intoOngoing =
    canGo && !item.ongoingAt
      ? () => {
          const undo = hub.setOngoing(item.id, true);
          toast(`Ongoing: ${item.title}`, { ms: 2200, undo });
        }
      : undefined;
  const outOfOngoing =
    item.ongoingAt && !item.done && !bought && !settling
      ? () => {
          const undo = hub.setOngoing(item.id, false);
          toast(`Not now: ${item.title}`, { ms: 2200, undo });
        }
      : undefined;
  const swipeRef = useSwipe<HTMLLIElement>({ right: intoOngoing, left: outOfOngoing });
  const onBy = item.ongoingAt && !item.done && !bought && item.ongoingBy && item.ongoingBy !== hub.meId ? hub.member(item.ongoingBy) : undefined;
  // (In the Ongoing card every row is ongoing: there it only says when it's my person's.)
  const ongoing = !!item.ongoingAt && !item.done && !bought && (!inTray || !!onBy);
  // A subtask in an Ongoing card, a step away from the page's task: which task it's part of.
  const partOf = inTray && !nested && item.parentId !== pageTask ? hub.item(item.parentId) : undefined;
  // A subtask unfolded here can be dragged anywhere in the list, outliner style (outline.ts says
  // where it lands; the rows part and a gap opens there, and the copy in the hand settles into it).
  // Onto a group, a folder's card, a step of the path or a folder's tab, it's its own task there.
  // Escape puts it back.
  const overlays = useOverlays();
  const mark = useMemo(dropMarks, []);
  const dwell = useMemo(() => dweller(), []);
  // Rested on a tab of the bar: pinned inside it.
  const rest = useMemo(() => restOnTabs(hub), [hub]);
  const place = useMemo(() => placer(hub, { among: true }), [hub]);
  type Target = { into?: HTMLElement; chip?: ChipKind; listId: string; parentId: string | null; before?: string | null; placed?: Placement };
  // Where it lands now (the drop goes there: under the hand there may be only the gap).
  const aimed = useRef<Target | null>(null);
  const outTarget = (p: { x: number; y: number }, from: { x: number; y: number }): Target | 'keep' | null => {
    // Onto a folder (its card, a step of the path, its tab in the bar): a task of its own there.
    const folder = folderAt(p);
    if (folder) return { into: folder.el, chip: 'move', listId: folder.listId, parentId: null };
    for (const e of document.elementsFromPoint(p.x, p.y)) {
      if (e.closest('.dragout')) continue;
      if (e.closest('li.row[data-id], .dropgap')) break;
      const group = e.closest<HTMLElement>('.aisle[data-list]');
      if (group) return { into: group, chip: 'move', listId: group.dataset.list!, parentId: null };
    }
    const pl = place(item, p, from.x);
    if (pl === 'keep' || !pl) return pl;
    return { into: pl.into, listId: pl.listId, parentId: pl.parentId, before: pl.before, placed: pl };
  };
  const outRef = useDragOut<HTMLLIElement>({
    label: item.title,
    enabled: !!nested && !!item.parentId && !readonly && !item.done,
    aim: (p, from) => {
      const t = p ? outTarget(p, from) : null;
      if (t !== 'keep') {
        aimed.current = t;
        mark(t ? { into: t.into, gap: t.placed?.gap } : null);
        dwell.at(t?.placed?.unfold);
      }
      rest.at(p);
      if (!p) dwell.stop();
      const now = aimed.current;
      return now?.chip ?? (now?.placed ? openGap()?.getBoundingClientRect() : null);
    },
    drop: () => {
      const t = aimed.current;
      mark(null);
      dwell.stop();
      aimed.current = null;
      const tab = rest.taken();
      if (tab) return pinDropped(hub, overlays.toast, tab, taskKey(item.id));
      if (!t) return;
      const was = { listId: item.listId, parentId: item.parentId ?? null };
      // Among its sisters: just its place changes.
      if (t.parentId === was.parentId && t.listId === was.listId && t.before !== undefined) {
        hub.move(item.id, { before: t.before });
        haptic('drop');
        return;
      }
      hub.move(item.id, { listId: t.listId, parentId: t.parentId, before: t.before ?? undefined });
      unfoldTo(t.parentId);
      haptic('success');
      const where = t.parentId ? `under “${hub.item(t.parentId)?.title ?? 'it'}”` : `its own task${t.listId !== was.listId ? ` in ${hub.list(t.listId)?.name ?? 'there'}` : ''}`;
      movedTo(hub, overlays, item.id, was.listId, t.parentId ? was.listId : t.listId, `${item.title}: ${where}`, () => hub.move(item.id, was));
    },
  });
  const setRefs = useCallback(
    (el: HTMLLIElement | null) => {
      swipeRef.current = el;
      outRef.current = el;
      if (typeof liRef === 'function') liRef(el);
      else if (liRef) (liRef as { current: HTMLLIElement | null }).current = el;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liRef],
  );

  // Its subtasks, unfolded right here (this device remembers which). A subtask's own unfold the
  // same way, as deep as they go; each level stays folded until it's opened.
  const unfolded = steps.total > 0 && prefs.unfolded.includes(item.id);
  const fold = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic('select');
    const now = getPrefs().unfolded;
    setPrefs({ unfolded: now.includes(item.id) ? now.filter((x) => x !== item.id) : [...now, item.id].slice(-200) });
  };
  // Only the open ones: the n/m on the chip already says how many are done. A ticked one settles
  // in place for a moment, then folds away (its own settle, so it doesn't hold the list's rows).
  const subSettle = useSettle<Item>();
  const kids = subSettle.view('kids', unfolded ? hub.childrenOf(item.id).filter((k) => !k.done) : []);
  // Its "…" menu, right here (everything it's set to, move, duplicate, delete, without going in): a right click, or on a
  // phone the three dots at the row's end.
  const menu = readonly || !hub.canEdit(item) ? undefined : () => overlays.openSheet((close) => <ItemMenu id={item.id} settings onClose={close} />);
  const photo = hub.photosOf(`item:${item.id}`)[0];
  const thumb = photo ? hub.shotOf('photo', photo.id) : null;

  // A task or a subtask is renamed where it is: a tap puts the cursor in its name, right where
  // the finger was. Going in is a second tap straight after the first (ui/twice.ts), and with a
  // mouse also the › at its end (a phone's row has none: rows.css).
  const rename = !tapOpens && !readonly;
  const [caret, setCaret] = useState<number | null>(null);
  const titleEl = useRef<HTMLSpanElement>(null);
  const open = () => {
    // What's written so far is kept first (a phone's tap on a button doesn't take the cursor away).
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.parentElement === titleEl.current) a.blur();
    navigate({ name: 'item', id: item.id });
  };
  // A tap that hasn't written the name yet (WRITE_WAIT_MS).
  const pending = useRef<number>(0);
  useEffect(() => () => clearTimeout(pending.current), []);
  const onRow = (e: MouseEvent) => {
    if (!rename) return open();
    if (caret !== null) return;
    const at = caretAt(titleEl.current, e.clientX, e.clientY, item.title.length);
    clearTimeout(pending.current);
    const stop = () => clearTimeout(pending.current);
    if (pressedByMouse() || !isIOS()) {
      // It waits a beat: a double tap goes straight in, never through a field (or a keyboard
      // coming up and sliding the page under the second tap).
      pending.current = window.setTimeout(() => setCaret(at), WRITE_WAIT_MS);
      tapTwice(e, open, stop);
      return;
    }
    // (An iPhone's finger at once, inside the tap: it only raises its keyboard for a field that
    // takes the cursor there.)
    flushSync(() => setCaret(at));
    tapTwice(e, open, stop);
  };
  const saveTitle = (title: string) => toast('Renamed', { ms: 2200, undo: hub.updateItem(item.id, { title }), group: 'renamed', many: (n) => `${n} renamed` });

  return (
    <li
      ref={setRefs}
      style={item.color ? ({ ...liStyle, '--row': colorOf(item.color) } as CSSProperties) : liStyle}
      {...dragProps}
      data-settle={item.id}
      data-id={item.id}
      className={`row row--tap ${item.done ? 'is-done' : ''} ${item.submittedAt && !item.done ? 'is-pending' : ''} ${readonly ? 'row--readonly' : ''} ${fresh ? 'row--fresh row--flash' : flash ? 'row--flash' : ''} ${settling ? 'is-settling' : ''} ${unfolded ? 'row--unfolded' : ''} ${nested ? 'row--nested' : ''} ${rename ? 'row--rename' : ''} ${caret !== null ? 'is-writing' : ''} ${item.color ? 'row--colored' : ''} ${liClass ?? ''}`}
      onClick={onRow}
      onContextMenu={menu ? onRightClick(menu) : undefined}
    >
      {/* Its own colour, behind everything in it (a layer of its own: whatever the list does to a
          row's background, under the mouse or in a drag, its colour stays). */}
      {item.color ? <span className="row__tint" aria-hidden="true" /> : null}
      {/* What letting go of a swipe will do, in the space the row uncovers. */}
      {intoOngoing ? (
        <span className="row__swipe row__swipe--right" aria-hidden="true">
          <Icon name={G.ongoing} className="row__swipeicon" />
        </span>
      ) : null}
      {outOfOngoing ? (
        <span className="row__swipe row__swipe--left" aria-hidden="true">
          <Icon name={G.close} className="row__swipeicon" />
        </span>
      ) : null}
      {item.stock != null ? <StockCount item={item} readonly={readonly} /> : <Check on={item.done || !!settling} color={list?.color} onToggle={onToggle} label={item.title} />}
      <div className="row__body">
        <span ref={titleEl} className="row__title" dir="auto">
          {caret !== null ? (
            <AutoTitle className="row__titleinput" label={`Name of ${item.title || 'this subtask'}`} value={item.title} caret={caret} onSave={saveTitle} onDone={() => setCaret(null)} />
          ) : (
            item.title || 'Untitled'
          )}
        </span>
        {caret !== null ? <EnterHint /> : null}
        {(showList && list) || req || vis || due || item.repeat || steps.total || twin || tags.length || ongoing || partOf ? (
          <span className="row__meta">
            {partOf ? (
              <span className="meta">
                <Icon name={G.subtask} />
                <span dir="auto">{partOf.title || 'Untitled'}</span>
              </span>
            ) : null}
            {twin ? <TwinTag twin={twin} more={hub.copies(item).length - 1} /> : null}
            {showList && list && !listLink ? (
              <span className="meta">
                <ListBullet list={list} size="xs" />
                <span dir="auto">{list.name}</span>
              </span>
            ) : showList && list ? (
              <button
                type="button"
                className="meta meta--link"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate({ name: 'list', id: list.id });
                }}
              >
                <ListBullet list={list} size="xs" />
                <span dir="auto">{list.name}</span>
              </button>
            ) : null}
            {req ? <ReqTag state={req} /> : null}
            {vis ? <VisTag item={item} /> : null}
            {due ? <span className={`meta ${due.soft ? 'meta--soft' : ''}`}>{due.text}</span> : null}
            {item.repeat ? (
              <span className="meta" title={describeRule(item.repeat, (n) => weekdayName(n))}>
                <Icon name={G.repeat} />
              </span>
            ) : null}
            {steps.total ? (
              <button
                type="button"
                className={`meta meta--fold ${unfolded ? 'is-open' : ''}`}
                aria-expanded={unfolded}
                aria-label={`${unfolded ? 'Fold' : 'Unfold'} the subtasks of ${item.title}: ${steps.done} of ${steps.total} done`}
                onClick={fold}
              >
                <Icon name={G.subtask} />
                {steps.done}/{steps.total}
                <Icon name={G.fold} className="chev meta__chev" />
              </button>
            ) : null}
            <TagPills ids={tags} />
            {ongoing ? (
              <span className="meta meta--ongoing">
                <Icon name={G.ongoing} />
                {onBy ? `${onBy.name}’s on it` : 'Ongoing'}
              </span>
            ) : null}
          </span>
        ) : null}
        {below}
      </div>
      {(item.urgent && !inUrgent && !item.done) || avatar || thumb || intoOngoing || outOfOngoing ? (
        <span className="row__trail">
          {intoOngoing ? (
            // With a mouse (no swipe): the same, from a button that shows on hover.
            <button
              type="button"
              className="row__ongo"
              aria-label={`Put ${item.title} in Ongoing`}
              title="Ongoing"
              onClick={(e) => {
                e.stopPropagation();
                intoOngoing();
              }}
            >
              <Icon name={G.ongoing} />
            </button>
          ) : outOfOngoing ? (
            // In it: the same place takes it out (the swipe left's ×).
            <button
              type="button"
              className="row__ongo row__ongo--out"
              aria-label={`Take ${item.title} out of Ongoing`}
              title="Not now"
              onClick={(e) => {
                e.stopPropagation();
                outOfOngoing();
              }}
            >
              <Icon name={G.close} />
            </button>
          ) : null}
          {item.urgent && !inUrgent && !item.done ? <UrgentTag /> : null}
          {avatar ? <Avatar member={avatar} size="xs" /> : null}
          {thumb ? <img className="row__thumb" src={thumb} alt="" /> : null}
        </span>
      ) : null}
      {/* On a phone there's no right click: the same menu, from three dots at the row's end. */}
      {menu ? (
        <button
          type="button"
          className="row__more"
          aria-label={`More for ${item.title}`}
          onClick={(e) => {
            e.stopPropagation();
            menu();
          }}
        >
          <Icon name={G.more} />
        </button>
      ) : null}
      {rename ? (
        <GlyphButton
          icon={G.go}
          label={`Open ${item.title}`}
          className="row__open"
          // (Its name being written: a press that took the cursor away would drop the "Double-click
          // to enter" line, and a subtask's tile in a card would shrink from under the mouse.)
          keepFocus
          onClick={(e) => {
            e.stopPropagation();
            open();
          }}
        />
      ) : null}
      {unfolded && kids.length ? (
        <SettleContext.Provider value={subSettle}>
          <ul className="rows rows--sub" onClick={(e) => e.stopPropagation()}>
            {kids.map(({ row: k, settling: s }) => (
              <ItemRow key={k.id} item={k} nested dateMode={dateMode} settling={s} />
            ))}
          </ul>
        </SettleContext.Provider>
      ) : null}
    </li>
  );
});

/** A row that can be picked up and moved (inside a <Sortable>); it stays put while it settles. */
export function SortableItemRow(p: Omit<ItemRowProps, 'liRef' | 'liStyle' | 'liClass' | 'dragProps'>) {
  const s = useSortableItem(p.item.id, { disabled: p.settling });
  return <ItemRow {...p} liRef={s.ref} liStyle={s.style} liClass={s.className} dragProps={s.props} />;
}

/** "Also on Home shopping": the same thing lives there too; tap to go to it. */
function TwinTag({ twin, more }: { twin: Item; /** How many places besides that one. */ more: number }) {
  const hub = useHub();
  const list = hub.list(twin.listId);
  if (!list) return null;
  return (
    <button
      type="button"
      className="meta meta--link meta--twin"
      onClick={(e) => {
        e.stopPropagation();
        navigate({ name: 'item', id: twin.parentId ?? twin.id });
      }}
    >
      <Icon name={G.linked} className="icon--xs" />
      <span dir="auto">{list.name}</span>
      {more > 0 ? <span className="num">+{more}</span> : null}
    </button>
  );
}
