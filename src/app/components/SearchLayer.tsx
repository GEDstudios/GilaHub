import { useEffect, useRef, useState } from 'react';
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
 * page you were on (still there, softly veiled). A tap on a result goes there (with a keyboard:
 * the arrows, then Enter); Close, Esc, a tap on the veil or any navigation puts it away.
 */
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
  const items = !term
    ? []
    : filtered
      ? runQuery(hub, { ...parsed!.query, listId: scope?.id ?? parsed!.query.listId }).slice(0, 60)
      : hub.search(term, scope ? 200 : 30).filter((i) => !scope || hub.isWithin(i.listId, scope.id)).slice(0, 30);
  const lists = term && !scope && !filtered ? hub.lists().filter((l) => fold(l.name).includes(fold(term))) : [];
  // Ways to narrow, a tap away: urgent, the days, whose, and our tags (the ones used last first).
  const add = (word: string) => {
    setQ((x) => `${x.trim()} ${word}`.trim() + ' ');
    input.current?.focus();
  };
  const drop = (token: string) => setQ((x) => x.replace(token, '').replace(/\s+/g, ' ').trimStart());
  const tagIdeas = [...new Set([...hub.recentTags(), ...hub.tags().map((t) => t.id)])].map((id) => hub.tag(id)).filter((t): t is NonNullable<typeof t> => !!t).slice(0, 8);
  const ideas = ['urgent', 'today', 'overdue', 'this week', 'next week', ...(hub.partner() ? ['mine', 'ours'] : [])];
  const keep = () => rememberSearch(term);

  // With the keyboard: ↓ and ↑ walk the results (folders, then tasks), Enter goes to the one lit.
  const hits: Array<Parameters<typeof navigate>[0]> = [...lists.map((l) => ({ name: 'list' as const, id: l.id })), ...items.map((i) => ({ name: 'item' as const, id: i.id }))];
  const [at, setAt] = useState(-1);
  useEffect(() => setAt(-1), [q]);
  const lit = Math.min(at, hits.length - 1);
  useEffect(() => {
    if (lit >= 0) document.querySelector('.searchlayer .row.is-lit')?.scrollIntoView({ block: 'nearest' });
  }, [lit]);
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      setAt(e.key === 'ArrowDown' ? Math.min(lit + 1, hits.length - 1) : Math.max(lit - 1, -1));
    } else if (e.key === 'Enter' && lit >= 0) {
      e.preventDefault();
      keep();
      navigate(hits[lit]);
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
            {lists.length ? (
              <ul className="rows">
                {lists.map((l, n) => (
                  <li key={l.id} className={`row row--tap ${n === lit ? 'is-lit' : ''}`} onClick={() => navigate({ name: 'list', id: l.id })}>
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
            ) : null}
            {items.length ? (
              <ul className="rows">
                {items.map((i, n) => (
                  <ItemRow key={i.id} item={i} showList liClass={lists.length + n === lit ? 'is-lit' : undefined} />
                ))}
              </ul>
            ) : null}
            {filtered && !items.length ? (
              <div className="searchlayer__none">
                <p>Nothing open matches that</p>
              </div>
            ) : null}
            {!filtered && !items.length && !lists.length ? (
              // Nothing by that name: make it, a task (here, when searching in a folder) or a folder.
              <div className="searchlayer__none">
                <p>Nothing matches “{term}”</p>
                <div className="searchlayer__make">
                  <button
                    type="button"
                    className="token"
                    onClick={() => {
                      closeSearch();
                      // Where the + would add it: this folder (and the ones inside), a task's
                      // subtasks on its page, else where new things from Today go.
                      const it = route.name === 'item' ? hub.item(route.id) : undefined;
                      const here = scope?.id ?? (route.name === 'list' ? route.id : it?.listId);
                      const inside = !!here && !it && hub.nestedLists(here).length > 0;
                      openSheet((close) => <QuickAddSheet onClose={close} text={term} listId={here} parentId={it?.id} route={inside} />);
                    }}
                  >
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
