import { useState } from 'react';
import { newId } from '../../core/ids';
import type { Item } from '../../core/model';
import { useHub } from '../context';
import { hideHome, queryKey, showHome } from '../home';
import { getPrefs, setPrefs } from '../prefs';
import { usePrefs } from '../usePrefs';
import { DUE_LABEL, runQuery, SORT_LABEL, type DueWindow, type TaskQuery, type TaskSort } from '../query';
import { humanDate, toDateStr } from '../../core/dates';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { Sheet, useOverlays } from '../ui/overlays';
import { ListBullet, Section, Switch, TextButton, Button } from '../ui/primitives';
import type { Settle } from '../ui/useSettle';
import { Options } from './chips';
import { PlaceTree } from './PlaceTree';
import { ItemRow } from './ItemRow';
import { TagPicker } from './Tags';
import { G } from '../ui/glyphs';
import { WhenRow } from './WhenCard';
import { howMany } from '../labels';
import type { Hub } from '../../core/hub';

const SHOWN = 8;

/** A filtered list of mine on Today: what it lets through, the first few, the rest a tap away. */
export function SavedListWidget({ id, settle }: { id: string; settle: Settle<Item> }) {
  const hub = useHub();
  const prefs = usePrefs();
  const { openSheet } = useOverlays();
  const [all, setAll] = useState(false);
  const saved = prefs.savedLists[id];
  if (!saved) return null;
  const found = runQuery(hub, saved.query);
  const rows = settle.view(`q:${id}`, all ? found : found.slice(0, SHOWN));
  return (
    <Section
      title={
        <>
          <Icon name={G.filter} className="icon--sm" />
          <span dir="auto">{saved.name}</span>
        </>
      }
      count={found.length}
      action={
        <TextButton onClick={() => openSheet((close) => <SavedListSheet id={id} onClose={close} />)}>
          Edit
        </TextButton>
      }
    >
      {rows.length ? (
        <ul className="rows">
          {rows.map(({ row: i, settling }) => (
            <ItemRow key={i.id} item={i} settling={settling} showList listLink={false} />
          ))}
        </ul>
      ) : (
        <p className="hint">Nothing right now.</p>
      )}
      {found.length > SHOWN ? (
        <TextButton onClick={() => setAll(!all)} className="savedlist__more">
          {all ? 'Fewer' : `${found.length - SHOWN} more`}
        </TextButton>
      ) : null}
    </Section>
  );
}

const DUES: Array<DueWindow | 'any'> = ['any', 'overdue', 'today', 'tomorrow', 'thisweek', 'next7', 'nextweek', 'nodate'];
const SORTS: TaskSort[] = ['due', 'newest', 'oldest'];
const PEEK = 3;

/** Its name from what it asks, when I don't give one ("#Work · Next week"). */
function autoName(hub: Hub, q: TaskQuery): string {
  const bits = [
    ...(q.tags ?? []).map((t) => `#${hub.tag(t)?.name ?? ''}`),
    q.listId ? hub.list(q.listId)?.name : null,
    q.due ? DUE_LABEL[q.due] : null,
    q.urgent ? 'Urgent' : null,
    q.side === 'mine' ? 'Mine' : q.side === 'ours' ? 'Ours' : null,
  ].filter(Boolean);
  return bits.join(' · ') || 'Everything open';
}

/** What a found task shows beside its name: the day it's due, or (sorted by age) the day it was created. */
function peekDay(i: Item, sort: TaskSort): string {
  if (sort !== 'due') return humanDate(toDateStr(new Date(i.createdAt)));
  return i.due ? humanDate(i.due) : '';
}

type Part = 'folder' | 'tags' | 'due' | 'whose' | 'sort';

/**
 * Make (or change) a filtered list for Today. One card of rows, each saying what it's set to
 * (Any, when it isn't): the folder (and the ones inside it), tags, when it's due, whose, urgent
 * only; then the order. A tap opens one row's choices at a time. Under them, the first few it
 * finds now, in that order, so what it does is seen, not described. Save puts it on Today.
 */
export function SavedListSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const hub = useHub();
  const { toast } = useOverlays();
  const was = id ? getPrefs().savedLists[id] : undefined;
  const [q, setQ] = useState<TaskQuery>(was?.query ?? {});
  const [name, setName] = useState(was?.name ?? '');
  const [part, setPart] = useState<Part | null>(null);
  const flip = (p: Part) => setPart(part === p ? null : p);
  /** Set a part and fold its row: one tap picks. */
  const pick = (next: TaskQuery) => {
    haptic('select');
    setQ(next);
    setPart(null);
  };
  const found = runQuery(hub, q);
  const folder = hub.list(q.listId);
  const tagNames = (q.tags ?? []).map((t) => hub.tag(t)?.name).filter(Boolean);
  const partner = hub.partner();
  const sort = q.sort ?? 'due';
  const save = () => {
    const key = id ?? newId(10);
    const lists = getPrefs().savedLists;
    setPrefs({ savedLists: { ...lists, [key]: { name: name.trim() || autoName(hub, q), query: q } } });
    if (!id) showHome(hub, queryKey(key));
    haptic('success');
    onClose();
    toast(id ? 'Saved' : 'On your Today');
  };
  const remove = () => {
    if (!id) return;
    const lists = { ...getPrefs().savedLists };
    const gone = lists[id];
    delete lists[id];
    hideHome(hub, queryKey(id));
    setPrefs({ savedLists: lists });
    onClose();
    toast(`${gone?.name ?? 'It'} is off Today`, {
      undo: () => {
        setPrefs({ savedLists: { ...getPrefs().savedLists, [id]: gone } });
        showHome(hub, queryKey(id));
      },
    });
  };
  return (
    <Sheet onClose={onClose} title={id ? 'Filtered list' : 'A filtered list on Today'}>
      {/* Unnamed, it's called what it asks for: the placeholder says so as it changes. */}
      <input className="field savedlist__name" dir="auto" value={name} placeholder={autoName(hub, q)} onChange={(e) => setName(e.target.value)} aria-label="List name" />

      <p className="panel__head">Show</p>
      <div className="group savedlist__rows">
        <WhenRow icon={G.folder} title="Folder" value={folder ? `${folder.name} and inside` : 'Any'} on={!!folder} open={part === 'folder'} onOpen={() => flip('folder')}>
          <PlaceTree
            value={q.listId ? { listId: q.listId, parentId: null } : null}
            root={{ label: 'Any folder', icon: G.folders, on: !q.listId }}
            onPick={(p) => pick({ ...q, listId: p?.listId ?? null })}
          />
        </WhenRow>
        <WhenRow icon={G.tag} title="Tags" value={tagNames.length ? tagNames.join(', ') : 'Any'} on={!!tagNames.length} open={part === 'tags'} onOpen={() => flip('tags')}>
          {/* Several tags: it stays open to pick more. */}
          <TagPicker value={q.tags ?? []} onChange={(tags) => setQ({ ...q, tags })} />
        </WhenRow>
        <WhenRow icon={G.date} title="Due" value={q.due ? DUE_LABEL[q.due] : 'Any'} on={!!q.due} open={part === 'due'} onOpen={() => flip('due')}>
          <Options
            value={q.due ?? 'any'}
            options={DUES.map((d) => ({ value: d, label: d === 'any' ? 'Any' : DUE_LABEL[d] }))}
            onPick={(v) => pick({ ...q, due: v === 'any' ? null : v })}
          />
        </WhenRow>
        {partner ? (
          <WhenRow icon={G.ours} title="Whose" value={q.side === 'mine' ? 'Mine' : q.side === 'ours' ? 'Ours' : 'Any'} on={!!q.side} open={part === 'whose'} onOpen={() => flip('whose')}>
            <Options
              value={q.side ?? 'all'}
              options={[
                { value: 'all', label: 'Any' },
                { value: 'mine', label: 'Mine', icon: G.mine },
                { value: 'ours', label: 'Ours', icon: G.ours },
              ]}
              onPick={(v) => pick({ ...q, side: v === 'all' ? null : (v as 'mine' | 'ours') })}
            />
          </WhenRow>
        ) : null}
        <WhenRow
          icon={G.urgent}
          title="Urgent only"
          value=""
          on={!!q.urgent}
          open={false}
          onOpen={() => setQ({ ...q, urgent: !q.urgent || undefined })}
          trail={<Switch on={!!q.urgent} label="Urgent only" onChange={(v) => setQ({ ...q, urgent: v || undefined })} />}
        />
      </div>

      <div className="group savedlist__rows">
        <WhenRow icon={G.sort} title="Sort by" value={SORT_LABEL[sort]} on={sort !== 'due'} open={part === 'sort'} onOpen={() => flip('sort')}>
          <Options value={sort} options={SORTS.map((o) => ({ value: o, label: SORT_LABEL[o] }))} onPick={(v) => pick({ ...q, sort: v === 'due' ? null : v })} />
        </WhenRow>
      </div>

      <div className="savedlist__peek" aria-live="polite">
        <p className="panel__head">{found.length ? `${howMany(found.length, 'task')} right now` : 'Nothing right now'}</p>
        {found.length ? (
          <ul className="savedlist__found">
            {found.slice(0, PEEK).map((i) => (
              <li key={i.id} className="savedlist__hit">
                <ListBullet list={hub.list(i.listId)} size="xs" />
                <span className="savedlist__title" dir="auto">
                  {i.title}
                </span>
                <span className="savedlist__day num">{peekDay(i, sort)}</span>
              </li>
            ))}
            {found.length > PEEK ? <li className="savedlist__also">and {found.length - PEEK} more</li> : null}
          </ul>
        ) : null}
      </div>

      <Button icon={id ? G.done : G.add} block onClick={save}>
        {id ? 'Save' : 'Put it on Today'}
      </Button>
      {id ? (
        <TextButton onClick={remove} className="savedlist__remove">
          Take it off Today
        </TextButton>
      ) : null}
    </Sheet>
  );
}
