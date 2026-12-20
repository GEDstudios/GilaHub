import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Hub } from '../../core/hub';
import { isStocked, type Item } from '../../core/model';
import { useHub } from '../context';
import { navigate } from '../router';
import type { NotePayload } from '../runtime';
import { usePutOff, useTick } from '../tick';
import { placeUrl } from './Notes';
import { answeredNote } from '../question';
import { haptic } from '../ui/haptics';
import { Icon, type IconName } from '../ui/Icon';
import { Glyph, showsGlyph } from '../ui/FolderMark';
import { useOverlays } from '../ui/overlays';
import { Avatar, Check, lineVars } from '../ui/primitives';
import { playSound, type SoundKind } from '../ui/sounds';
import { G } from '../ui/glyphs';
import { watchers } from '../ui/watchers';

/**
 * Something arrived while the app is open (a reminder came due, my person asked me something,
 * did it, left a note, a push landed). It drops in from the top as the thing itself, small:
 *   a task          its card in its folder's colour, with its real tick and one "later"
 *                   (an hour on, or tomorrow): done or put off right there, nothing to open;
 *   from my person  the same card in their colour, saying what they did ("Hila asks", "Hila
 *                   added", "Hila did it"), with the one thing I'd answer: I'm on it (asks), the
 *                   tick as my OK (did it), the tick itself (added);
 *   a note          a small sticky, as it will be on its page;
 *   anything else   a line on ink (they're on a folder now, a few things at once).
 * Each kind has its own few notes (sounds.ts). Tap it to go there; flick it up, close it with its
 * small ×, or let it be, and it's gone.
 */
export type Arrival = Pick<NotePayload, 'title' | 'body' | 'url' | 'from' | 'later' | 'ok'> & {
  /** What kind: a push says (NotePayload.kind); `brief` is several things at once. */
  kind?: NotePayload['kind'] | 'brief';
};

type Shown = Arrival & { id: number };

/**
 * Was I looking when it happened? While the app is in the background the phone shows the
 * system notification; the card is only for what arrives while I'm looking, never a repeat of
 * what the phone already said (once I come back, or reopen the app).
 */
let visibleSince = typeof document !== 'undefined' && document.visibilityState === 'visible' ? Date.now() : Infinity;
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    visibleSince = document.visibilityState === 'visible' ? Date.now() : Infinity;
  });
export const sawItHappen = (at: number): boolean => typeof document !== 'undefined' && document.visibilityState === 'visible' && at >= visibleSince - 1500;
let queue: Shown[] = [];
let seq = 1;
const { tell: emit, watch } = watchers();

/** The few notes each kind arrives with. */
const VOICE: Partial<Record<NonNullable<Arrival['kind']>, SoundKind>> = { ask: 'ask', did: 'did', back: 'back', note: 'note', onit: 'onit', urgent: 'urgent', added: 'added', answer: 'note' };
const voiceOf = (a: Arrival): SoundKind => (a.kind && VOICE[a.kind]) || (a.title.startsWith('⚡') ? 'urgent' : 'notify');

export function announce(a: Arrival): void {
  // The same thing twice in a row (a push and the sync that follows it) shows once.
  if (queue.some((q) => q.title === a.title && q.body === a.body)) return;
  queue = [...queue, { ...a, id: seq++ }].slice(-3);
  playSound(voiceOf(a));
  haptic('drop');
  emit();
}

function dismiss(id: number) {
  queue = queue.filter((q) => q.id !== id);
  emit();
}

/** "/i/abc" → "abc": a thing to do. */
const itemOf = (url?: string) => (url ? /^\/i\/([A-Za-z0-9]+)$/.exec(url)?.[1] : undefined);

const MARK: Partial<Record<NonNullable<Arrival['kind']>, IconName>> = { onit: G.ongoing, urgent: G.urgent, brief: G.today, added: G.add, did: G.done, question: G.question };

/** How long it stays when left alone, and how far up a flick sends it away. */
const STAY_MS = 7000;
const FLICK = 30;

export function Arrivals() {
  const list = useSyncExternalStore(
    watch,
    () => queue,
  );
  const top = list.at(-1);
  if (!top) return null;
  return <Card key={top.id} a={top} more={list.length - 1} />;
}

function Card({ a, more }: { a: Shown; more: number }) {
  const hub = useHub();
  const tick = useTick();
  const putOff = usePutOff();
  const { toast } = useOverlays();
  const [leaving, setLeaving] = useState(false);
  const [dy, setDy] = useState(0);
  const start = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = itemOf(a.url);
  const item = id ? hub.item(id) : undefined;
  const from = hub.member(a.from);
  const kind = a.kind ?? (item ? 'reminder' : undefined);

  const leave = (after = 0) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setLeaving(true);
      setTimeout(() => dismiss(a.id), 240);
    }, after);
  };
  const stay = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => leave(), STAY_MS);
  };
  useEffect(() => {
    stay();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const open = () => {
    leave();
    if (a.url) navigate(a.url);
  };

  // A flick up sends it away; a finger on it keeps it.
  const drag = {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = e.clientY;
      if (timer.current) clearTimeout(timer.current);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (start.current !== null) setDy(Math.min(0, e.clientY - start.current));
    },
    onPointerUp: () => {
      start.current = null;
      if (dy < -FLICK) leave();
      else {
        setDy(0);
        stay();
      }
    },
    onPointerCancel: () => {
      start.current = null;
      setDy(0);
      stay();
    },
    // A mouse let go off the card never says "up" to it: without this the card waited forever.
    onPointerLeave: (e: React.PointerEvent) => {
      if (start.current === null || e.pointerType !== 'mouse') return;
      start.current = null;
      if (dy < -FLICK) leave();
      else {
        setDy(0);
        stay();
      }
    },
  };
  // A mouse can't flick: the small × sends it away from any card.
  const close = (
    <button
      type="button"
      className="arrival__x"
      aria-label="Dismiss"
      title="Dismiss"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        leave();
      }}
    >
      <Icon name={G.close} />
    </button>
  );
  const lifted = dy < 0 ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined;
  const extra = more ? <span className="arrival__more num">+{more}</span> : null;

  // A task, as itself: its card, its tick, and the one thing I'd do about it.
  if (item && (kind === 'reminder' || kind === 'ask' || kind === 'did' || kind === 'back' || kind === 'added')) {
    const mine = kind === 'reminder';
    const list = hub.list(item.listId);
    const canTick = !item.done && hub.canEdit(item);
    const who = mine ? null : from ? (kind === 'ask' ? `${from.name} asks` : kind === 'added' ? `${from.name} added` : kind === 'back' ? `${from.name}: not yet` : `${from.name} did it${a.ok && !item.done ? ' · OK?' : ''}`) : a.title;
    const onIt = kind === 'ask' && canTick && !isStocked(item) && !item.ongoingAt;
    return (
      <div className={`arrival arrival--task ${leaving ? 'is-leaving' : ''} ${item.done ? 'is-done' : ''}`} role="alert" style={{ ...lineVars(mine ? list?.color : (from?.color ?? list?.color)), ...lifted }} {...drag}>
        {canTick || item.done ? (
          <Check
            on={item.done}
            disabled={!canTick}
            label={a.ok ? `OK: ${item.title}` : `Done: ${item.title}`}
            onToggle={() => {
              haptic('tick');
              tick(item);
              leave(520);
            }}
          />
        ) : null}
        <button type="button" className="arrival__main" onClick={open}>
          {who ? <span className="arrival__who">{who}</span> : null}
          <strong className="arrival__title" dir="auto">
            {item.title}
          </strong>
          {mine && a.body ? (
            <span className="arrival__meta" dir="auto">
              {/* Its folder's own mark when it has one; the bell otherwise (the bolt, when urgent). */}
              {item.urgent ? <Icon name={G.urgent} /> : showsGlyph(list?.icon) ? <Glyph icon={list?.icon} className="arrival__glyph" /> : <Icon name={G.remind} />}
              {a.body}
            </span>
          ) : null}
        </button>
        {mine && canTick ? <Later item={item} onDone={() => leave(120)} run={putOff} hub={hub} /> : null}
        {onIt ? (
          <button
            type="button"
            className="arrival__btn"
            aria-label={`I’m on it: ${item.title}`}
            title="I’m on it"
            onClick={() => {
              haptic('select');
              const undo = hub.setOngoing(item.id, true);
              toast(from ? `${from.name} will see you’re on it` : 'On it', { undo });
              leave(120);
            }}
          >
            <Icon name={G.ongoing} />
          </button>
        ) : null}
        {extra}
        {close}
      </div>
    );
  }

  // A note, as it will be on its page: a small sticky.
  if (kind === 'note') {
    return (
      <div className={`arrival arrival--note ${leaving ? 'is-leaving' : ''}`} role="alert" style={lifted} {...drag}>
        <button type="button" className="arrival__sticky" onClick={open}>
          <span className="arrival__who">{from ? `From ${from.name}` : a.title}</span>
          {a.body ? (
            <span className="arrival__words" dir="auto">
              {a.body}
            </span>
          ) : null}
        </button>
        {extra}
        {close}
      </div>
    );
  }

  // Anything else: a line on ink.
  return (
    <div className={`arrival arrival--line ${leaving ? 'is-leaving' : ''}`} role="alert" style={lifted} {...drag}>
      <button type="button" className="arrival__main" onClick={open}>
        {from ? (
          <Avatar member={from} size="md" />
        ) : (
          <span className="arrival__mark">
            <Icon name={(kind && MARK[kind]) || G.remind} />
          </span>
        )}
        <span className="arrival__text">
          <strong dir="auto">{a.title}</strong>
          {a.body ? <span dir="auto">{a.body}</span> : null}
        </span>
      </button>
      {extra}
      {close}
    </div>
  );
}

/** Not now: one small clock. What it does depends on the thing (Hub.later); its name says which. */
function Later({ item, hub, run, onDone }: { item: Item; hub: Hub; run: (item: Item) => void; onDone: () => void }) {
  const kind = hub.laterKind(item);
  const label = kind === 'hour' ? 'In an hour' : kind === 'skip' ? 'Skip this time' : 'Tomorrow';
  return (
    <button
      type="button"
      className="arrival__btn"
      aria-label={`${label}: ${item.title}`}
      title={label}
      onClick={() => {
        haptic('select');
        run(item);
        onDone();
      }}
    >
      <Icon name={G.time} />
    </button>
  );
}

/**
 * Watch what sync brings in: a note my person just left me, something they just asked me, their
 * answer to the week's question. Only what arrives while the app is open (not what was there
 * when it opened).
 */
export function useArrivalWatch(hub: Hub): void {
  useEffect(() => {
    const seen = new Set<string>();
    const since = Date.now();
    const look = () => {
      const partner = hub.partner();
      if (!partner) return;
      for (const n of hub.notesForMe()) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        if (n.createdAt > since && n.by !== hub.meId && sawItHappen(n.createdAt)) announce({ kind: 'note', from: partner.id, title: `A note from ${partner.name}`, body: n.text, url: placeUrl(n.place) });
      }
      for (const i of hub.store.all('item')) {
        if (seen.has(`ask:${i.id}`) || i.done || i.requestedBy !== partner.id || i.assignee !== hub.meId) continue;
        seen.add(`ask:${i.id}`);
        if ((i.createdAt ?? 0) > since && sawItHappen(i.createdAt ?? 0)) announce({ kind: 'ask', from: partner.id, title: `${partner.name} asks`, body: i.title, url: `/i/${i.id}` });
      }
      const me = hub.me();
      for (const a of hub.store.all('answer')) {
        if (a.by !== partner.id || !a.text || seen.has(`answer:${a.id}`)) continue;
        seen.add(`answer:${a.id}`);
        const note = me && a.at > since && sawItHappen(a.at) ? answeredNote(hub, a.week, partner, me) : null;
        if (note) announce(note);
      }
    };
    look();
    return hub.store.subscribe(look);
  }, [hub]);
}
