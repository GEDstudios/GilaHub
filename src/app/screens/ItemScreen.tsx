import { PathCrumbs } from '../components/PathCrumbs';
import { addPhotoTo, Photos, usePastePhotos } from '../components/Photos';
import { useBackGuard } from '../ui/backGuard';
import { AlsoSheet, alsoLabel, ItemMenu } from '../components/ItemMenu';
import { StockCount } from '../components/StockCount';
import { useAlsoShop } from '../alsoShop';
import { tourOpened } from '../tour';
import { useEffect, useRef, useState } from 'react';
import { relativeAgo } from '../../core/dates';
import { Children } from '../components/Children';
import { OngoingTray } from '../components/FolderItems';
import { taskOngoing } from '../views';
import { useSummary } from '../components/InlineEditor';
import { draftOf, TaskSettings, useHighlight } from '../components/TaskSettings';
import { putOff, useTick } from '../tick';
import { QuickAddSheet } from '../components/QuickAddSheet';
import { useAddAction } from '../addAction';
import { useHub } from '../context';
import { back, navigate } from '../router';
import { Icon } from '../ui/Icon';
import { useOverlays } from '../ui/overlays';
import { SyncBadge } from '../components/SyncBadge';
import { Avatar, Band, Check, Empty, IconButton, lineVars, Section, StarButton, ThanksButton, Button } from '../ui/primitives';
import { RequestActions } from '../components/RowTags';
import { AutoTitle } from '../ui/AutoTitle';
import { G } from '../ui/glyphs';
import { haptic } from '../ui/haptics';

export function ItemScreen({ id }: { id: string }) {
  const hub = useHub();
  const tick = useTick();
  const { openSheet, toast } = useOverlays();
  const summarize = useSummary();
  const item = hub.item(id);
  const [inQuick, setQuick] = useHighlight(id);
  const [notes, setNotes] = useState(item?.notes ?? '');
  useEffect(() => setNotes(item?.notes ?? ''), [item?.notes]);
  // The + adds a step of this item (a chip in the sheet makes it its own task instead).
  const openNew = () => openSheet((close) => <QuickAddSheet onClose={close} listId={item?.listId} parentId={item?.id} />);
  useAddAction(openNew, 'Add a subtask');
  usePastePhotos(`item:${id}`, !!item && hub.canEdit(item));
  // From a notification's buttons: ?do=done (or ok) ticks it, ?do=later puts it off, ?do=onit says I'm on it.
  useEffect(() => {
    const act = new URLSearchParams(location.search).get('do');
    const it = hub.item(id);
    if (!act || !it) return;
    try {
      history.replaceState(null, '', location.pathname);
    } catch {
      /* sandboxed */
    }
    if ((act === 'done' || act === 'ok') && !it.done) {
      if (hub.canEdit(it)) tick(it);
    } else if (act === 'later') putOff(hub, toast, it);
    else if (act === 'onit') hub.setOngoing(id, true);
  }, [hub, id]);

  // What it was when I opened it: Back asks before leaving with changes (keep them, or put it back).
  const tracked = ['title', 'notes', 'due', 'dueTime', 'repeat', 'remind', 'nag', 'assignee', 'urgent', 'color', 'private', 'owner', 'tags', 'needsOk'] as const;
  const snapOf = (it: typeof item) => (it ? Object.fromEntries(tracked.map((k) => [k, it[k] ?? null])) : null);
  const [snap] = useState(() => snapOf(item));
  // The name being typed counts too (it's only saved once the field lets go).
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const changed = !!item && !!snap && (JSON.stringify(snapOf(item)) !== JSON.stringify(snap) || notes !== (item.notes ?? '') || titleDraft !== null);
  const upToRef = useRef<() => void>(() => back({ name: 'today' }));
  useBackGuard({
    dirty: changed,
    title: 'Keep your changes?',
    text: 'You changed this task. Keep it as it is now, or put it back the way it was.',
    saveLabel: 'Keep changes',
    discardLabel: 'Put it back',
    onSave: () => {
      const it = hub.item(id);
      if (it && notes !== (it.notes ?? '')) hub.updateItem(id, { notes });
      if (it && titleDraft?.trim()) hub.updateItem(id, { title: titleDraft.trim() });
      setTitleDraft(null);
      upToRef.current();
    },
    onDiscard: () => {
      const it = hub.item(id);
      if (it && snap) {
        const privacy = it.private !== snap.private || it.owner !== snap.owner;
        hub.updateItem(id, snap as Parameters<typeof hub.updateItem>[1]);
        if (privacy) hub.rescope(id);
        setNotes((snap.notes as string | null) ?? '');
      }
      setTitleDraft(null);
      upToRef.current();
    },
  });

  // Start here: "Open me" is done by opening it (ticked as you leave, after reading).
  useEffect(
    () => () => {
      const it = hub.item(id);
      if (it) tourOpened(hub, it);
    },
    [hub, id],
  );

  if (!item) {
    return (
      <>
        <Band title="Not here" onBack={() => back({ name: 'today' })} />
        <Empty title="This item is gone" text="It may have been deleted, or made private by its owner." />
      </>
    );
  }

  const list = hub.list(item.listId);
  const ancestors = hub.ancestors(item);
  const editable = hub.canEdit(item);
  const logs = hub
    .logsFor(id)
    .filter((l) => l.kind === 'done')
    .slice(0, 5);
  const asker = item.requestedBy ? hub.member(item.requestedBy) : undefined;
  const iAsked = item.requestedBy === hub.meId;
  const upTo = ancestors.length
    ? { name: 'item' as const, id: ancestors[ancestors.length - 1].id }
    : list
      ? { name: 'list' as const, id: list.id }
      : { name: 'today' as const };
  upToRef.current = () => back(upTo);
  // (Those in Ongoing are in its Ongoing card, not the list of subtasks.)
  const steps = hub.childrenOf(id).filter((i) => !i.ongoingAt);
  const ongoing = taskOngoing(hub, id);

  // One thing, several places: "Also in Home shopping" (a tap lists them, to go there or stop).
  const copies = hub.copies(item);
  const openAlso = () => openSheet((close) => <AlsoSheet id={id} onClose={close} />);

  // Its photos (a chip adds one; they show above the notes).
  const photoN = hub.photosOf(`item:${id}`).length;
  const addPhoto = () => addPhotoTo(hub, toast, `item:${id}`);

  const onToggle = () => {
    if (hub.canEdit(item)) tick(item);
  };

  const draft = draftOf(hub, item);

  return (
    <>
      <Band
        onBack={() => {
          // The app's own back arrow keeps what was changed (the notes and a name being typed too) and leaves.
          const it = hub.item(id);
          if (it && notes !== (it.notes ?? '')) hub.updateItem(id, { notes });
          if (it && titleDraft?.trim()) hub.updateItem(id, { title: titleDraft.trim() });
          back(upTo);
        }}
        mini={item.title}
        actions={
          editable ? (
            <>
              {/* Highlights: a star by the "…" */}
              <StarButton
                on={inQuick}
                onLabel="In your Highlights"
                offLabel="Add to your Highlights"
                onChange={setQuick}
              />
              <IconButton
                icon={G.more}
                label="More"
                onClick={() => openSheet((close) => <ItemMenu id={id} onClose={close} />)}
              />
              <SyncBadge page />
            </>
          ) : (
            <SyncBadge page />
          )
        }
        crumbs={
          // Where it lives, from the top: every step goes there. In two places, it says the other one.
          <PathCrumbs
            also={editable && copies.length ? { label: alsoLabel(hub, item), onClick: openAlso } : undefined}
            steps={[
              { key: 'projects', label: 'Folders', go: () => navigate({ name: 'lists' }) },
              ...[...(list ? hub.listPath(list.id) : []), ...(list ? [list] : [])].map((l) => ({
                key: l.id,
                label: l.name,
                go: () => navigate({ name: 'list', id: l.id }),
                // A subtask dragged up onto it: out on its own, there.
                drop: editable ? l.id : undefined,
              })),
              ...ancestors.map((a) => ({
                key: a.id,
                label: a.title,
                go: () => navigate({ name: 'item', id: a.id }),
                dropItem: editable ? a.id : undefined,
              })),
            ]}
          />
        }
      >
        <div className={`hero hero--item ${item.done ? 'is-done' : ''}`} style={lineVars(item.color ?? list?.color)}>
          <div className="hero__top">
            <AutoTitle value={item.title} onSave={(t) => hub.updateItem(id, { title: t })} readOnly={!editable} onDraft={setTitleDraft} />
            {item.stock != null ? <StockCount item={item} readonly={!editable} /> : <Check on={item.done} onToggle={onToggle} label={item.done ? 'Mark not done' : 'Mark done'} />}
          </div>
          <p className="hero__sub">
            {item.submittedAt && !item.done
              ? iAsked
                ? `${hub.member(item.submittedBy)?.name ?? 'They'} says it’s done. Waiting for your OK.`
                : `Done. Waiting for ${asker?.name ?? 'their'} OK.`
              : item.done
                ? `Done${item.doneAt ? ` ${relativeAgo(item.doneAt)}` : ''}${item.doneBy && item.doneBy !== hub.meId ? ` by ${hub.member(item.doneBy)?.name ?? ''}` : ''}.`
                : item.paused
                  ? 'Paused.'
                  : `${summarize(draft) === 'No date' ? '' : summarize(draft)}${asker && !iAsked ? (item.sentBackAt ? ` ${asker.name} said not yet.` : ` ${asker.name} asked.`) : ''}`}
            {item.repeat && item.lastDoneAt && !item.done
              ? ` Last done ${relativeAgo(item.lastDoneAt)}${item.lastDoneBy && item.lastDoneBy !== hub.meId ? ` by ${hub.member(item.lastDoneBy)?.name ?? ''}` : ''}.`
              : ''}
          </p>
          {editable ? (
            // A photo: at the card's foot, under the tick.
            <button type="button" className="herophoto" aria-label={photoN ? `Add a photo (${photoN})` : 'Add a photo'} title="Add a photo, or paste one" onClick={() => void addPhoto()}>
              <Icon name={G.photo} />
              {photoN ? <span className="herophoto__n num">{photoN}</span> : null}
            </button>
          ) : null}
        </div>
      </Band>

      <div className="column">
        {item.submittedAt && !item.done && iAsked ? <RequestActions item={item} className="reqacts--page" /> : null}

        {editable ? <TaskSettings id={id} /> : null}

        <Photos on={`item:${id}`} />

        <textarea
          className="notes"
          dir="auto"
          value={notes}
          readOnly={!editable}
          placeholder={editable ? 'Add a note…' : ''}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== (item.notes ?? '') && hub.updateItem(id, { notes })}
          aria-label="Notes"
        />

        {/* Its subtasks in Ongoing: in its own card, inside it (not its folder's), out of the list below. */}
        {ongoing.open.length || ongoing.done.length ? (
          <OngoingTray
            taskId={id}
            open={ongoing.open}
            done={ongoing.done}
            onOut={(i) => hub.toggle(i.id)}
            onClear={() => {
              const undo = hub.clearDone([item.listId], ongoing.done.map((i) => i.id));
              haptic('success');
              toast(`Cleared ${ongoing.done.length}`, { undo });
            }}
            onEmpty={() => {
              const undo = hub.emptyOngoing([item.listId], ongoing.open.map((i) => i.id), ongoing.done.map((i) => i.id));
              haptic('success');
              toast('Ongoing emptied', { undo });
            }}
          />
        ) : null}

        {steps.length ? (
          <Section title="Subtasks" count={steps.length}>
            <Children listId={item.listId} parentId={id} readonly={!editable} />
          </Section>
        ) : null}
        {/* None yet: the add row says it all, so no heading over nothing. It keeps its place (and
            the cursor) as the first subtask appears above it: Enter, and the next can be written. */}
        {editable ? <SubtaskAdd listId={item.listId} parentId={id} /> : null}

        {logs.length ? (
          <Section title="History">
            <ul className="rows rows--plain">
              {logs.map((l) => {
                const by = hub.member(l.by);
                return (
                  <li key={l.id} className="row">
                    <Avatar member={by} size="xs" />
                    <div className="row__body">
                      <span className="row__title">
                        {by?.id === hub.meId ? 'You' : by?.name}{' '}
                        <span className="row__aside">
                          {new Date(l.at).toLocaleString(undefined, {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </span>
                      </span>
                    </div>
                    {l.by !== hub.meId ? (
                      <ThanksButton on={!!l.thankedBy} label="Say thanks" onToggle={() => hub.thank(l.id)} />
                    ) : l.thankedBy ? (
                      <span className="heart is-on" title="Thanked">
                        <Icon name={G.thanked} />
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
      </div>
    </>
  );
}

/** Write a subtask straight into the task's list of subtasks: Enter adds it and keeps going. */
function SubtaskAdd({ listId, parentId }: { listId: string; parentId: string }) {
  const hub = useHub();
  const alsoShop = useAlsoShop();
  const [t, setT] = useState('');
  const add = () => {
    const v = t.trim();
    if (!v) return;
    alsoShop(hub.addItem(listId, { title: v, parentId }));
    setT('');
  };
  return (
    <label className="composer__stepadd subtaskadd">
      <Icon name={G.add} className="icon--sm" />
      <input
        value={t}
        dir="auto"
        onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder="Add a subtask"
        aria-label="Add a subtask"
        enterKeyHint="next"
      />
      {t.trim() ? (
        <Button small onMouseDown={(e) => e.preventDefault()} onClick={add} className="composer__stepgo">
          Add
        </Button>
      ) : null}
    </label>
  );
}

