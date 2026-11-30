import { useEffect, useRef, useState } from 'react';
import { nearness } from '../../smart/fuzzy';
import { fold } from '../../smart/normalize';
import { hasFilters, parseSearch, runQuery } from '../query';
import { useHub } from '../context';
import { navigate, useRoute } from '../router';
import { clearRecentSearches, closeSearch, recentSearches, rememberSearch, searchEverywhere, useSearchOpen, useSearchScope } from '../search';
import { Icon } from '../ui/Icon';
import { lockScroll, useOverlays } from '../ui/overlays';
import { useLayer } from '../ui/layers';
import { QuickAddSheet } from './QuickAddSheet';
import { NewFolderSheet } from './NewFolderSheet';
import { ListBullet, TextButton, GlyphButton, IconButton } from '../ui/primitives';
import { ItemRow } from './ItemRow';
import { G } from '../ui/glyphs';

/**
 * Search in place: a field drops into the top of the screen and the results float over the
 * page you were on (still there, softly veiled). A tap on a result goes there. Enter takes the
 * first thing offered: the first result (the arrows move to another), or, with nothing found,
 * making a task of what was typed. Close, Esc, a tap on the veil or any navigation puts it away.
 * Typos are forgiven: after what matches as written come the close matches (smart/fuzzy.ts).
 */

/** At most this many close matches: they're a second guess, not the answer. */
const NEAR_MAX = 8;
export function SearchLayer() {
  const open = useSearchOpen();
  if (!open) return null;
  return <Layer />;
}

function Layer() {
  const hub = useHub();
  const { openSheet } = useOverlays();
  const route = useRoute();
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState(recentSearches);
  const input = useRef<HTMLInputElement>(null);
  const first = useRef(route);

  // Any navigation (a result, Back, a tab) closes it.
  useEffect(() => {
    if (route !== first.current && JSON.stringify(route) !== JSON.stringify(first.current)) closeSearch();
  }, [route]);

  // Over the page, not a page: Back and Esc close it.
  useLayer(true, closeSearch);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    const unlock = lockScroll();
    document.documentElement.classList.add('is-searching');
    return () => {
      unlock();
      document.documentElement.classList.remove('is-searching');
    };
  }, []);

  const scope = hub.list(useSearchScope());
  const term = q.trim();
  // "#work urgent this week report": tags, urgency and days are filters; the rest, words.
  const parsed = term ? parseSearch(hub, term) : null;
  const filtered = !!parsed && hasFilters(parsed.query);
  const find = (near: boolean) =>
    !term
      ? []
      : filtered
        ? runQuery(hub, { ...parsed!.query, listId: scope?.id ?? parsed!.query.listId }, undefined, near).slice(0, 60)
        : hub.search(term, scope ? 200 : 30, near).filter((i) => !scope || hub.isWithin(i.listId, scope.id)).slice(0, 30);
  const items = find(false);
  const folders = term && !scope && !filtered ? hub.lists() : [];
  const words = fold(term).split(' ').filter(Boolean);
  const lists = folders.filter((l) => fold(l.name).includes(fold(term)));
  // A typo away ("tomtao"), or the words in another order: shown after what matches as written.
  const nearLists = folders.filter((l) => words.length > 0 && !lists.includes(l) && nearness(words, fold(l.name)) >= 0).slice(0, NEAR_MAX);
  const nearItems = find(true).slice(0, NEAR_MAX - nearLists.length);
  const exact = lists.length + items.length;
  const nearby = nearLists.length + nearItems.length;
  // Ways to narrow, a tap away: urgent, the days, whose, and our tags (the ones used last first).
  const add = (word: string) => {
    setQ((x) => `${x.trim()} ${word}`.trim() + ' ');
    input.current?.focus();
  };
  const drop = (token: string) => setQ((x) => x.replace(token, '').replace(/\s+/g, ' ').trimStart());
  const tagIdeas = [...new Set([...hub.recentTags(), ...hub.tags().map((t) => t.id)])].map((id) => hub.tag(id)).filter((t): t is NonNullable<typeof t> => !!t).slice(0, 8);
  const ideas = ['urgent', 'today', 'overdue', 'this week', 'next week', ...(hub.partner() ? ['mine', 'ours'] : [])];
  const keep = () => rememberSearch(term);

  // With the keyboard: Enter goes to the result that's lit, the first one until ↓ and ↑ walk to
  // another (folders, then tasks; then the close matches the same way). Nothing found: Enter
  // makes a task of the words, as the first thing offered then does.
  const hits: Array<Parameters<typeof navigate>[0]> = [
    ...lists.map((l) => ({ name: 'list' as const, id: l.id })),
    ...items.map((i) => ({ name: 'item' as const, id: i.id })),
    ...nearLists.map((l) => ({ name: 'list' as const, id: l.id })),
    ...nearItems.map((i) => ({ name: 'item' as const, id: i.id })),
  ];
  /** Folders as rows; `from` is where they sit among the results (for the one the arrows are on). */
  const folderRows = (ls: typeof lists, from: number) =>
    ls.length ? (
      <ul className="rows">
        {ls.map((l, n) => (
          <li key={l.id} className={`row row--tap ${from + n === lit ? 'is-lit' : ''}`} onClick={() => navigate({ name: 'list', id: l.id })}>
            <ListBullet list={l} size="md" />
            <div className="row__body">
              <span className="row__title" dir="auto">
                {l.name}
              </span>
              <span className="row__meta">
                <span className="meta">Folder</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    ) : null;
  const taskRows = (its: typeof items, from: number) =>
    its.length ? (
      <ul className="rows">
        {its.map((i, n) => (
          <ItemRow key={i.id} item={i} showList tapOpens liClass={from + n === lit ? 'is-lit' : undefined} />
        ))}
      </ul>
    ) : null;
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [q]);
  const lit = Math.min(at, hits.length - 1);
  // Nothing by that name (and no filters in the words): it can be made, a task or a folder.
  const canMake = !!term && !filtered && !exact;
  const makeTask = () => {
    closeSearch();
    // Where the + would add it: this folder (and the ones inside), a task's subtasks on its
    // page, else where new things from Today go.
    const it = route.name === 'item' ? hub.item(route.id) : undefined;
    const here = scope?.id ?? (route.name === 'list' ? route.id : it?.listId);
    const inside = !!here && !it && hub.nestedLists(here).length > 0;
    openSheet((close) => <QuickAddSheet onClose={close} text={term} listId={here} parentId={it?.id} route={inside} />);
  };
  useEffect(() => {
    if (lit >= 0) document.querySelector('.searchlayer .row.is-lit')?.scrollIntoView({ block: 'nearest' });
  }, [lit]);
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      setAt(e.key === 'ArrowDown' ? Math.min(lit + 1, hits.length - 1) : Math.max(lit - 1, 0));
    } else if (e.key === 'Enter' && lit >= 0) {
      e.preventDefault();
      keep();
      navigate(hits[lit]);
    } else if (e.key === 'Enter' && canMake) {
      e.preventDefault();
      makeTask();
    }
  };

  return (
    <div className="searchlayer" role="dialog" aria-modal="true" aria-label="Search">
      <button type="button" className="searchlayer__veil" aria-label="Close search" tabIndex={-1} onClick={closeSearch} />
      <div className="searchlayer__top">
        <div className="searchlayer__field column">
          <label className="searchlayer__box">
            <Icon name={G.search} className="icon--sm" />
            <input
              ref={input}
              value={q}
              dir="auto"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeys}
              placeholder={scope ? `Search ${scope.name}` : 'Search, or #tag, urgent, this week…'}
              aria-label="Search"
              enterKeyHint="search"
              autoComplete="off"
            />
            {q ? (
              <GlyphButton icon={G.close} label="Clear" onClick={() => setQ('')} />
            ) : null}
          </label>
          <IconButton icon={G.close} label="Close" onClick={closeSearch} />
        </div>
      </div>

      <div className="searchlayer__body column">
        {scope ? (
          <div className="tokens searchlayer__scope">
            <button type="button" className="token is-on" onClick={searchEverywhere} aria-label={`Only in ${scope.name}. Tap to search everything`}>
              <ListBullet list={scope} size="xs" />
              <span dir="auto">In {scope.name}</span>
              <Icon name={G.close} className="token__x" />
            </button>
          </div>
        ) : null}
        {parsed?.parts.length ? (
          <div className="tokens searchlayer__parts" aria-label="Filters">
            {parsed.parts.map((pt) => (
              <button key={pt.token} type="button" className="token is-on" onClick={() => drop(pt.token)} aria-label={`Remove ${pt.label}`}>
                {pt.kind === 'tag' ? <Icon name={G.tag} /> : <Icon name={G.filter} />}
                <span dir="auto">{pt.label}</span>
                <Icon name={G.close} className="token__x" />
              </button>
            ))}
          </div>
        ) : null}
        {!term ? (
          <div className="searchlayer__card searchlayer__ideas">
            <p className="searchlayer__label">Narrow it down</p>
            <div className="tokens">
              {ideas.map((w) => (
                <button key={w} type="button" className="token" onClick={() => add(w)}>
                  <Icon name={w === 'urgent' ? G.urgent : w === 'mine' ? G.mine : w === 'ours' ? G.ours : G.date} />
                  <span>{w[0].toUpperCase() + w.slice(1)}</span>
                </button>
              ))}
              {tagIdeas.map((t) => (
                <button key={t.id} type="button" className="token" onClick={() => add(`#${t.name.replace(/\s+/g, '')}`)}>
                  <Icon name={G.tag} />
                  <span dir="auto">{t.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {!term && recent.length ? (
          <div className="searchlayer__card searchlayer__recent">
            <div className="tokens">
              {recent.map((r) => (
                <button key={r} type="button" className="token" onClick={() => setQ(r)}>
                  <Icon name={G.recent} />
                  <span dir="auto">{r}</span>
                </button>
              ))}
              <TextButton
                onClick={() => {
                  clearRecentSearches();
                  setRecent([]);
                }}
                className="searchlayer__forget"
              >
                Clear
              </TextButton>
            </div>
          </div>
        ) : null}

        {term ? (
          <div className="searchlayer__card" onClickCapture={keep}>
            {folderRows(lists, 0)}
            {taskRows(items, lists.length)}
            {nearby ? (
              <>
                <p className="searchlayer__near">{exact ? 'Close matches' : 'Not found as written. Close matches'}</p>
                {folderRows(nearLists, exact)}
                {taskRows(nearItems, exact + nearLists.length)}
              </>
            ) : null}
            {filtered && !exact && !nearby ? (
              <div className="searchlayer__none">
                <p>Nothing open matches that</p>
              </div>
            ) : null}
            {canMake ? (
              // Nothing by that name: make it, a task (here, when searching in a folder) or a folder.
              <div className="searchlayer__none">
                {nearby ? null : <p>Nothing matches “{term}”</p>}
                <div className="searchlayer__make">
                  {/* (Ringed when it's what Enter does: nothing was found, not even nearly.) */}
                  <button type="button" className={`token ${hits.length ? '' : 'is-lit'}`} onClick={makeTask}>
                    <Icon name={G.add} />
                    <span dir="auto">Create “{term}” task?</span>
                  </button>
                  {scope ? null : (
                    <button
                      type="button"
                      className="token"
                      onClick={() => {
                        closeSearch();
                        openSheet((close) => <NewFolderSheet onClose={close} name={term} />);
                      }}
                    >
                      <Icon name={G.folder} />
                      <span dir="auto">Create “{term}” folder?</span>
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
