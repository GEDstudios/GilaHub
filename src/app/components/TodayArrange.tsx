import { useState, type CSSProperties, type ReactNode } from 'react';
import { today as todayStr } from '../../core/dates';
import { useHub } from '../context';
import { hiddenWidgets, hideHome, homePreview, isDefaultHome, isWidget, MAX_HOME_FOLDERS, pinnedFolders, reorderHome, resetHome, showHome, slotTitle, visibleHome, WIDGETS } from '../home';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { useOverlays } from '../ui/overlays';
import { useLayer, within } from '../ui/layers';
import { PlaceTree } from './PlaceTree';
import { SavedListSheet } from './SavedList';
import { FolderMark } from '../ui/FolderMark';
import { Sortable, useSortableItem } from '../ui/Sortable';
import { todayView } from '../views';
import { listKey, listIdOf } from '../../core/keys';
import { G } from '../ui/glyphs';
import { TextButton, GlyphButton } from '../ui/primitives';

/**
 * Edit Today, on Today itself: every block shows as itself (a short, still peek of what it
 * holds) on a white card you can pick up and move, with an × to hide it. Hidden blocks wait
 * as hatched cards at the end; tap one to bring it back. Up to 3 folders can join. Each
 * change saves at once; Done leaves.
 */
export function TodayArrange({ peek }: { peek: (key: string) => ReactNode }) {
  const hub = useHub();
  const { toast, openSheet } = useOverlays();
  const [picking, setPicking] = useState(false);
  useLayer(picking, () => setPicking(false), within('.homeghost--pick'));
  const ref = todayStr();
  const v = todayView(hub, ref);
  const keys = visibleHome(hub).map((s) => s.key);
  const hidden = hiddenWidgets(hub);
  const pins = pinnedFolders(hub);
  const free = hub.lists().filter((l) => !pins.includes(l.id));
  const full = pins.length >= MAX_HOME_FOLDERS;

  const reset = () => {
    const undo = resetHome(hub);
    setPicking(false);
    toast('Today is back to the default', { undo });
  };

  return (
    <div className="homecards">
      <Sortable
        ids={keys}
        grips
        onMove={(next) => reorderHome(hub, next)}
        label={(k) => slotTitle(hub, k)}
        renderOverlay={(k) => <CardFace k={k} peek={peek(k)} sub={homePreview(k, hub, v).text} />}
      >
        {keys.map((k) => (
          <HomeCard key={k} k={k} peek={peek(k)} sub={homePreview(k, hub, v).text} onHide={() => hideHome(hub, k)} />
        ))}
      </Sortable>

      {hidden.map((k) => (
        <button key={k} type="button" className="homeghost hatch" onClick={() => (haptic('tick'), showHome(hub, k))} aria-label={`Show ${WIDGETS[k].title(hub)}`}>
          <span className="homeghost__add">
            <Icon name={G.add} className="icon--sm" />
          </span>
          <span className="homeghost__text">
            <span className="homeghost__title">{WIDGETS[k].title(hub)}</span>
            <span className="homeghost__sub">{homePreview(k, hub, v).text}</span>
          </span>
        </button>
      ))}

      {free.length ? (
        <div className={`homeghost hatch homeghost--pick ${picking ? 'is-open' : ''}`}>
          <button
            type="button"
            className="homeghost__row"
            disabled={full}
            aria-expanded={picking}
            onClick={() => setPicking(!picking)}
            title={full ? `Up to ${MAX_HOME_FOLDERS} folders` : undefined}
          >
            <span className="homeghost__add">
              <Icon name={G.folder} className="icon--sm" />
            </span>
            <span className="homeghost__text">
              <span className="homeghost__title">Pin a folder</span>
              <span className="homeghost__sub">{full ? `Up to ${MAX_HOME_FOLDERS}` : 'Its open things, right here'}</span>
            </span>
          </button>
          {picking && !full ? (
            // The usual folder tree, folded: open a folder to reach the ones inside.
            <div className="homeghost__tree">
              <PlaceTree
                disabled={(p) => pins.includes(p.listId)}
                hint={(p) => (pins.includes(p.listId) ? 'on Today' : null)}
                onPick={(p) => {
                  if (!p) return;
                  setPicking(false);
                  showHome(hub, listKey(p.listId));
                }}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* A list of my own: by tag, folder, due, urgent, whose */}
      <button type="button" className="homeghost hatch" onClick={() => openSheet((close) => <SavedListSheet onClose={close} />)}>
        <span className="homeghost__add">
          <Icon name={G.filter} className="icon--sm" />
        </span>
        <span className="homeghost__text">
          <span className="homeghost__title">Add a filtered list</span>
          <span className="homeghost__sub">A tag, a folder, what’s due next week…</span>
        </span>
      </button>

      {isDefaultHome(hub) ? null : (
        <div className="homereset">
          <TextButton onClick={reset}>
            Back to the default
          </TextButton>
        </div>
      )}
    </div>
  );
}

function HomeCard({ k, peek, sub, onHide }: { k: string; peek: ReactNode; sub: string; onHide: () => void }) {
  const hub = useHub();
  const s = useSortableItem(k);
  const title = slotTitle(hub, k);
  return (
    <section ref={s.ref} style={s.style as CSSProperties} className={`homecard ${s.className}`} {...s.props} data-grip="card">
      <CardHead k={k} title={title}>
        <GlyphButton icon={G.close} filled label={`Hide ${title}`} onClick={onHide} />
        <button type="button" data-grip ref={s.gripRef} {...s.gripProps} className="homecard__grip" aria-label={`Move ${title}`}>
          <Icon name={G.grip} />
        </button>
      </CardHead>
      <Peek peek={peek} sub={sub} />
    </section>
  );
}

/** The lifted copy. */
function CardFace({ k, peek, sub }: { k: string; peek: ReactNode; sub: string }) {
  const hub = useHub();
  return (
    <section className="homecard is-lifted">
      <CardHead k={k} title={slotTitle(hub, k)}>
        <span className="homecard__grip">
          <Icon name={G.grip} />
        </span>
      </CardHead>
      <Peek peek={peek} sub={sub} />
    </section>
  );
}

function CardHead({ k, title, children }: { k: string; title: string; children: ReactNode }) {
  const hub = useHub();
  const list = hub.list(listIdOf(k));
  return (
    <header className="homecard__head">
      <span className="homecard__mark">
        {list ? <FolderMark color={list.color} icon={list.icon} size="sm" /> : isWidget(k) ? <Icon name={WIDGETS[k].icon} /> : k.startsWith('q:') ? <Icon name={G.filter} /> : null}
      </span>
      <span className="homecard__title" dir="auto">
        {title}
      </span>
      {children}
    </header>
  );
}

/** A still, short look at the block itself; when it has nothing now, what it would show. */
function Peek({ peek, sub }: { peek: ReactNode; sub: string }) {
  return (
    <div className="homecard__peek" inert>
      {peek ?? null}
      <p className="homecard__sub">{sub}</p>
    </div>
  );
}
