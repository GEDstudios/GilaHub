import { useAutosize } from '../ui/AutoTitle';
import { navigate } from '../router';
import { useAlsoShop } from '../alsoShop';
import { useEffect, useRef, useState } from 'react';
import { suggestFromCatalog } from '../../smart/categorize';
import { splitPasted } from '../../smart/normalize';
import { composerPlaceholder, splitSteps } from '../compose';
import { useHub } from '../context';
import { getPrefs } from '../prefs';
import { usePrefs } from '../usePrefs';
import { folderView } from '../views';
import { Icon } from '../ui/Icon';
import { Sheet, useOverlays } from '../ui/overlays';
import { usePasteImages } from '../ui/pasteImage';
import { useBackGuard } from '../ui/backGuard';
import { lineVars, Button, GlyphButton, useNudge } from '../ui/primitives';
import { TaskSwatches } from './pickers';
import { setHighlight } from '../highlights';
import { pickPhoto, photosFrom } from './Photos';
import { STOCK_START, StockSteppers, type StockLevels } from './StockCount';
import { UrgentTag } from './RowTags';
import { EChip } from './chips';
import { InlineEditor, useSummary } from './InlineEditor';
import { listChip, tagChip, useCompose, type ComposeSeed } from './QuickAdd';
import type { Field } from '../draft';
import { G } from '../ui/glyphs';
import type { Hub } from '../../core/hub';
import { isStocked, type ThingColor } from '../../core/model';

/**
 * A thing half-written in New is kept on this device while the sheet is open, so a reload (an
 * update, a pull, the phone's own) brings it back as it was: the words, the folder, the chips,
 * the subtasks. Closing the sheet, or adding, lets it go.
 */
const DRAFT_KEY = 'gila-hub:composer';
const DRAFT_TTL = 24 * 3600_000;

/** What a task can have beyond its chips, set while it's being written and put on it once it's made. */
interface More {
  note: string;
  stock: StockLevels | null;
  ongoing: boolean;
  star: boolean;
  /** Its own colour (unset: none). */
  color?: ThingColor | null;
}
const NO_MORE: More = { note: '', stock: null, ongoing: false, star: false };

interface ComposerDraft {
  /** (Its photos aren't kept: too big to hold on to.) */
  more?: More;
  text: string;
  listId: string;
  parentId: string | null;
  defaultDue?: string | null;
  route?: boolean;
  own: string[];
  asStep: boolean;
  seed: ComposeSeed;
  at: number;
}

function saveDraft(d: ComposerDraft | null) {
  try {
    if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked */
  }
}

/** The draft left by a reload, if it's recent and still has somewhere to go. */
export function pendingDraft(hub: Hub): ComposerDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as ComposerDraft | null;
    if (!d || Date.now() - d.at > DRAFT_TTL || !hub.list(d.listId) || (!d.text?.trim() && !d.own?.length)) return null;
    return d;
  } catch {
    return null;
  }
}

/** What tapping outside New does: set by the composer (save what's written), else just close. */
type Outside = { current: (() => void) | null };

/**
 * New: the one way to add, from the black + on every screen. You write straight onto the
 * colour card, with every option right under it: the folder, subtasks (typed in a list, or in
 * the words: "Pack: towels, hats"), date, repeat, notification, who, who sees it, urgent. It opens pointed at where you
 * are: `listId` (any kind of folder), `parentId` (a step of this item), `defaultDue` (a
 * day), else the last folder you added to, else To do. Add puts it there and closes.
 */
export function QuickAddSheet({
  onClose,
  defaultDue,
  listId,
  parentId,
  route,
  text,
  restore,
}: {
  onClose: () => void;
  /** A draft a reload interrupted: back exactly as it was. */
  restore?: ComposerDraft;
  /** Start with these words on the card (a suggestion tapped on the page). */
  text?: string;
  defaultDue?: string | null;
  listId?: string;
  /** On an item's page: add a step of it (a chip turns it into its own task). */
  parentId?: string | null;
  /** From the combined Shopping tab: route each item to the list it belongs on. */
  route?: boolean;
}) {
  const hub = useHub();
  const lists = hub.lists();
  const last = getPrefs().lastList;
  const outside = useRef<() => void>(null) as Outside;
  // A tap outside keeps what's written (it's added); with nothing written it just closes.
  const onOutside = () => (outside.current ? outside.current() : onClose());
  if (restore && hub.list(restore.listId))
    return (
      <Sheet onClose={onClose} label="New" onOutside={onOutside}>
        <Composer
          listId={restore.listId}
          parentId={restore.parentId}
          defaultDue={restore.defaultDue}
          route={restore.route}
          initialText={restore.text}
          restore={restore}
          onDone={onClose}
          outside={outside}
        />
      </Sheet>
    );
  // Not from a folder (Today, search…): where I said new things go. Mine: my private To-Do.
  // Ours: the last shared folder I added to (never a private one).
  const shared = (l: { visibility: string }) => l.visibility !== 'private';
  const mine = getPrefs().todayNew !== 'ours' ? hub.list(hub.personalFolderId()) : undefined;
  const initial =
    (listId && hub.list(listId)) ||
    (mine && !mine.archived ? mine : undefined) ||
    (last && lists.find((l) => l.id === last && (mine !== undefined || shared(l)))) ||
    lists.find((l) => l.name === 'To do' && shared(l)) ||
    lists.find(shared) ||
    lists[0];
  return (
    <Sheet onClose={onClose} label="New" onOutside={onOutside}>
      {initial ? (
        <Composer listId={initial.id} parentId={parentId ?? null} defaultDue={defaultDue} route={route && !!listId} initialText={text} onDone={onClose} outside={outside} />
      ) : (
        <p className="hint">Make a folder first. Everything you add lives in one.</p>
      )}
    </Sheet>
  );
}

/** Every option, right there: the same for every folder. */
const FIELDS: Field[] = ['when', 'repeat', 'remind', 'who', 'vis', 'urgent'];

function Composer({
  listId,
  parentId,
  defaultDue,
  route,
  initialText = '',
  restore,
  onDone,
  outside,
}: {
  outside?: Outside;
  listId: string;
  parentId: string | null;
  defaultDue?: string | null;
  route?: boolean;
  initialText?: string;
  restore?: ComposerDraft;
  onDone: () => void;
}) {
  const hub = useHub();
  const prefs = usePrefs();
  const { toast } = useOverlays();
  const alsoShop = useAlsoShop();
  const summarize = useSummary();
  const [text, setText] = useState(initialText);
  const [roll] = useState(Math.random);
  const [asStep, setAsStep] = useState(restore ? restore.asStep : !!parentId);
  const [own, setOwn] = useState<string[]>(restore?.own ?? []);
  const [stepText, setStepText] = useState('');
  // Everything else a task can have, here from the start: a note, photos, a count, Ongoing, a star.
  const [more, setMore] = useState<More>(restore?.more ?? NO_MORE);
  const [photos, setPhotos] = useState<string[]>([]);
  // A picture pasted anywhere in the sheet. It takes a moment to read: added before that (paste,
  // Enter), it goes on the task that was made.
  const madeId = useRef<string | null>(null);
  usePasteImages((files) => {
    void photosFrom(files, toast).then((urls) => {
      const id = madeId.current;
      if (!id) return setPhotos((p) => [...p, ...urls]);
      if (hub.item(id)) for (const u of urls) hub.addPhoto(`item:${id}`, u);
    });
  });
  const noteField = useRef<HTMLTextAreaElement>(null);
  useAutosize(more.note, noteField);
  const field = useRef<HTMLTextAreaElement>(null);
  // "Task: a, b and c" puts its steps in the words (not for shopping, nor for a step itself).
  const words = asStep ? { head: text, steps: [] } : splitSteps(text);
  const c = useCompose({
    listId,
    parentId: asStep ? parentId : null,
    defaultDue,
    text: words.head,
    route,
    seed: restore?.seed,
  });

  // A tap outside: what's written is added (and the sheet goes); nothing written, it just closes.
  if (outside)
    outside.current = () => {
      if (c.parsed.title.trim() && save(undefined, false)) saveDraft(null);
      onDone();
    };

  // Back with something written: save it, or discard it (closing the question keeps writing).
  useBackGuard({
    dirty: !!text.trim() || own.length > 0 || !!more.note.trim() || photos.length > 0,
    title: 'Save this task?',
    saveLabel: 'Save it',
    discardLabel: 'Discard',
    onSave: () => {
      if (!c.parsed.title.trim() || !save(undefined, false)) return onDone();
      saveDraft(null);
      onDone();
    },
    onDiscard: () => {
      saveDraft(null);
      onDone();
    },
  });

  // Kept while it's being written (a reload brings it back); gone once added or closed.
  const keep = text.trim() || own.length ? JSON.stringify({ text, own, asStep, seed: c.seed, more }) : '';
  useEffect(() => {
    if (!keep) return saveDraft(null);
    saveDraft({ text, listId, parentId, defaultDue, route, own, asStep, seed: c.seed, more, at: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keep]);
  useEffect(() => () => saveDraft(null), []);
  const { draft, dest, parsed } = c;
  const title = parsed.title.trim();
  // A private task is mine alone: nobody else to give it to.
  const fields = FIELDS.filter((f) => f !== 'who' || draft.visibility !== 'private');
  const steps = c.parent ? [] : [...words.steps, ...own];
  const parent = hub.item(parentId);

  // The card's text grows with what you write.
  useAutosize(text, field);

  // Take the focus (the tap already raised the keyboard; see ui/keyboard.ts).
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);

  /** Add it and close. "Already there" and "brought back" still say so. */
  const [nudged, nudge] = useNudge();
  const submit = (raw?: string) => {
    // Nothing written: say so on the card, and put the cursor there.
    if (raw === undefined && !title) return nudge(field.current);
    // The card closes; the toast says where it went when that isn't in sight.
    if (!save(raw, false)) return;
    saveDraft(null);
    onDone();
  };

  /** Save the task and its subtasks; returns the new ids (the task, then each subtask). */
  const save = (raw?: string, listed = true): { id: string; kids: string[] } | null => {
    const id = c.commit(raw === undefined ? undefined : raw, {
      listed,
      // (Words tapped from the suggestions are another thing: only what was written gets these.)
      then:
        raw === undefined
          ? (id) => {
              madeId.current = id;
              if (more.note.trim()) hub.updateItem(id, { notes: more.note.trim() });
              for (const p of photos) hub.addPhoto(`item:${id}`, p);
              if (more.stock && !c.parent) hub.setStock(id, more.stock);
              // (Counted and with enough in, it isn't a task: the hub leaves it out of Ongoing.)
              if (more.ongoing) hub.setOngoing(id, true);
              if (more.star) setHighlight(id, true);
              if (more.color) hub.updateItem(id, { color: more.color });
            }
          : undefined,
    });
    if (!id) return null;
    const made = hub.item(id);
    const kids = made
      ? steps.map((t) => {
          const kid = hub.addItem(made.listId, { title: t, parentId: id });
          alsoShop(kid);
          return kid;
        })
      : [];
    return { id, kids };
  };

  /** Open a subtask fully: the task is saved (with all its subtasks) and that subtask's page opens. */
  const openSub = (i: number) => {
    if (!title) return;
    const r = save();
    if (!r) return;
    onDone();
    const kid = r.kids[i];
    // Through the task, so Back from the subtask lands on it.
    if (kid)
      setTimeout(() => {
        navigate({ name: 'item', id: r.id });
        navigate({ name: 'item', id: kid });
      }, 0);
  };

  /** Change the subtasks in place. Ones that came from the words ("Pack: a, b") move into the list, and the words keep only the task. */
  const editSteps = (next: string[]) => {
    if (words.steps.length) setText(words.head);
    setOwn(next);
  };

  const addStep = () => {
    const t = stepText.trim();
    if (!t) return;
    setOwn((s) => [...s, t]);
    setStepText('');
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const lines = splitPasted(e.clipboardData.getData('text'));
    if (lines.length < 2) return;
    e.preventDefault();
    hub.store.batch(() => {
      // Backwards: each new task goes on top, so they read as pasted.
      for (const l of [...lines].reverse()) c.commit(l, { quiet: true });
    });
    toast(`Added ${lines.length} items to ${dest?.name ?? 'your list'}`);
    onDone();
  };

  const sub = c.parent ? `A subtask of ${c.parent.title}` : summarize(draft, { listName: dest?.name });

  // While typing: what you might mean (the catalog); on an empty card: Again? (done here before, due again).
  const suggestions: string[] = c.parent
    ? []
    : title
      ? suggestFromCatalog(title, undefined, 4)
          .map((s) => s.label)
          .filter((s) => s.toLowerCase() !== title.toLowerCase())
      : folderView(hub, dest?.id ?? listId, !!route, 'list', prefs.dismissed)
          .again.slice(0, 5)
          .map((s) => s.name);

  // Where it goes (a folder, or a task in one): not when it's already a subtask being added in place.
  const extras = [
    ...(c.fixedParent ? [] : [listChip(c, hub.lists())]),
    // Its tags: what the words suggest, or picked here.
    tagChip(c, hub),
    // The rarer things, behind the arrow until one is set: a count to keep stocked, doing it now,
    // a place in my Highlights, a photo.
    ...(c.parent
      ? []
      : [
          {
            key: 'stock',
            label: more.stock ? `${more.stock.stock} in stock` : 'Stock',
            icon: G.stock,
            set: !!more.stock,
            late: true,
            panel: () => <StockDraft value={more.stock} onChange={(stock) => setMore((m) => ({ ...m, stock }))} />,
          },
          // (Something counted can be ongoing while it's one to buy: at or under its buy-at count.)
          ...(more.stock && isStocked(more.stock) ? [] : [{ key: 'ongoing', label: 'Ongoing', icon: G.ongoing, set: more.ongoing, late: true, toggle: () => setMore((m) => ({ ...m, ongoing: !m.ongoing })) }]),
        ]),
    { key: 'star', label: more.star ? 'In Highlights' : 'Highlight', icon: G.highlight, set: more.star, late: true, toggle: () => setMore((m) => ({ ...m, star: !m.star })) },
    {
      key: 'color',
      label: 'Color',
      lead: <span className="echip__dot" style={lineVars(more.color ?? 'white')} />,
      set: !!more.color,
      late: true,
      panel: () => <TaskSwatches value={more.color} onChange={(color) => setMore((m) => ({ ...m, color }))} />,
    },
    {
      key: 'photo',
      label: photos.length > 1 ? `${photos.length} photos` : 'Photo',
      icon: G.photo,
      set: photos.length > 0,
      late: true,
      toggle: () => void pickPhoto().then((url) => url && setPhotos((p) => [...p, url])),
    },
    // The folder's template, on by itself: a tap adds this one without it.
    ...(c.hasTpl
      ? [
          {
            key: 'tpl',
            label: c.useTpl ? 'Template' : 'No template',
            icon: G.template,
            set: c.useTpl,
            toggle: () => c.setUseTpl(!c.useTpl),
          },
        ]
      : []),
  ];

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      // From any field (the note, a subtask): Ctrl or ⌘ with Enter adds it.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className={`ccard ccard--lg composer__card ${nudged && !title ? 'is-nudged' : ''}`} style={lineVars(more.color ?? dest?.color)}>
        <span className="ccard__top">
          <textarea
            ref={field}
            className="ccard__input composer__input"
            value={text}
            dir="auto"
            rows={1}
            onChange={(e) => {
              setText(e.target.value.replace(/\n/g, ' '));
              if (!e.target.value) c.reset();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            onPaste={onPaste}
            placeholder={c.parent ? 'A subtask' : composerPlaceholder(hub.partner()?.name, roll) || 'A new thing'}
            aria-label={c.parent ? 'A subtask' : 'What needs doing?'}
            enterKeyHint="enter"
            autoComplete="off"
            data-autofocus=""
          />
          {draft.urgent ? (
            <span className="ccard__badge">
              <UrgentTag />
            </span>
          ) : draft.repeat ? (
            <span className="ccard__badge">
              <Icon name={G.repeat} className="icon--sm" />
            </span>
          ) : null}
        </span>
        <span className="ccard__sub" aria-live="polite">
          {nudged && !title ? 'Write what it is first' : sub}
        </span>
      </div>

      {suggestions.length ? (
        <div className="tokens tokens--scroll composer__suggest">
          {suggestions.map((s) => (
            <button key={s} type="button" className="token" onClick={() => submit(s)}>
              <Icon name={G.add} />
              <span dir="auto">{s}</span>
            </button>
          ))}
        </div>
      ) : null}

      <InlineEditor
        whoMode="compose"
        keepTyping
        value={draft}
        onChange={c.change}
        fields={fields}
        allowedVis={c.allowed}
        repeatFrom="schedule"
        extras={extras}
        after={
          <>
            {parent ? (
              <EChip
                icon={asStep ? G.subtask : G.task}
                label={asStep ? 'A subtask' : 'Its own task'}
                set={asStep}
                open={false}
                onToggle={() => setAsStep(!asStep)}
              />
            ) : null}
          </>
        }
      />

      {photos.length ? (
        <div className="photos composer__photos" role="group" aria-label="Photos">
          {photos.map((src, i) => (
            <button key={i} type="button" className="photos__print" aria-label={`Photo ${i + 1}: take it off`} title="Take it off" onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))}>
              <img src={src} alt="" />
            </button>
          ))}
        </div>
      ) : null}

      <label className="composer__stepadd composer__note">
        <Icon name={G.note} className="icon--sm" />
        <textarea ref={noteField} rows={1} value={more.note} dir="auto" onChange={(e) => setMore((m) => ({ ...m, note: e.target.value }))} placeholder="Add a note" aria-label="A note" />
      </label>

      {!c.parent ? (
        <div className="composer__steps">
          {steps.length ? (
            <ul className="composer__steplist">
              {steps.map((t, i) => (
                <li key={i} className="composer__step">
                  <span className="composer__stepdot" aria-hidden="true" />
                  <input
                    className="composer__stepinput"
                    value={t}
                    dir="auto"
                    onChange={(e) => editSteps(steps.map((x, j) => (j === i ? e.target.value : x)))}
                    onBlur={() => !t.trim() && editSteps(steps.filter((_, j) => j !== i))}
                    aria-label={`Subtask ${i + 1}`}
                  />
                  <GlyphButton icon={G.go} label={`Open ${t}`} disabled={!title} onClick={() => openSub(i)} />
                  <GlyphButton icon={G.close} label={`Remove ${t}`} onClick={() => editSteps(steps.filter((_, j) => j !== i))} />
                </li>
              ))}
            </ul>
          ) : null}
          <label className="composer__stepadd">
            <Icon name={G.add} className="icon--sm" />
            <input
              value={stepText}
              dir="auto"
              onChange={(e) => setStepText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addStep();
                }
              }}
              onBlur={addStep}
              placeholder="Add a subtask"
              aria-label="Add a subtask"
              enterKeyHint="next"
            />
            {stepText.trim() ? (
              <Button small onMouseDown={(e) => e.preventDefault()} onClick={addStep} className="composer__stepgo">
                Add
              </Button>
            ) : null}
          </label>
        </div>
      ) : null}

      <div className="sheet__foot composer__foot">
        <Button block type="submit" unready={!title} className="composer__add">
          Add
        </Button>
      </div>
    </form>
  );
}

/** Kept stocked, on a task not made yet: opening it starts the count; the × stops it. */
function StockDraft({ value, onChange }: { value: StockLevels | null; onChange: (v: StockLevels | null) => void }) {
  useEffect(() => {
    if (!value) onChange(STOCK_START);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!value) return null;
  return (
    <>
      <StockSteppers value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      <div className="stockfoot">
        <span className="stockfoot__where">
          <Icon name={G.stock} className="icon--xs" />
          Counted, not ticked: it comes up to buy when it runs low
        </span>
        <GlyphButton icon={G.close} className="stockfoot__stop" label="Stop counting" onClick={() => onChange(null)} />
      </div>
    </>
  );
}
