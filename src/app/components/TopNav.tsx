import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useIdeasBadge, useOpenIdeas } from './Ideas';
import { ArrangeButton, TabFan } from './TabBar';
import { openSearch } from '../search';
import { useHub } from '../context';
import { usePrefs } from '../usePrefs';
import { navigate, useRoute } from '../router';
import { SyncDot } from './SyncBadge';
import { Icon } from '../ui/Icon';
import { useBarEdit } from '../barEdit';
import { Avatar, lineVars, Logo } from '../ui/primitives';
import { FolderMark } from '../ui/FolderMark';
import { activeTabKey, inTabsByTab, pinsOf, setPins, tabsOf, unpinInTab, type TabDef } from '../tabs';
import { GlyphButton } from '../ui/primitives';
import { useOverlays } from '../ui/overlays';
import { folderCount, todayRef, todayView } from '../views';
import { listIdOf } from '../../core/keys';
import { G } from '../ui/glyphs';

/**
 * A computer's top bar: the phone's tab bar, moved up and laid out flat. The brand; the tabs
 * (Today, your pins, Folders) in the middle; search, ideas and the two of us on the right.
 * Adding (the black +) and a note for my person float bottom right, as they do on the phone.
 */
export function TopNav() {
  const route = useRoute();
  const hub = useHub();
  const openIdeas = useOpenIdeas();
  const ideas = useIdeasBadge();
  const prefs = usePrefs();
  const on = activeTabKey(hub, route);
  const v = todayView(hub, todayRef());
  // Today's due, and each pinned folder's open things (with what's inside it).
  const counts: Record<string, number> = { today: v.dueCount };
  for (const k of pinsOf(hub)) {
    const l = hub.list(listIdOf(k));
    if (l) counts[k] = folderCount(hub, l).n;
  }
  const tabs = tabsOf(hub).filter((t) => t.key !== 'search');
  // A folder held over this bar: where it would land.
  const { aim, arranging } = useBarEdit();
  const { toast } = useOverlays();
  const me = hub.me();
  const partner = hub.partner();
  const menu = useTabMenu(tabs);
  return (
    <header className="topnav">
      <div className="topnav__in">
        <button type="button" className="topnav__brand" onClick={() => navigate('/')} aria-label="Today">
          <Logo size={24} />
        </button>
        {/* Also where a folder dragged up lands, pinned (barEdit: [data-key], ends are anchors). */}
        <nav className={`topnav__tabs ${aim ? 'is-receiving' : ''} ${aim?.refusing ? 'is-refusing' : ''}`} aria-label="Places">
          {tabs.map((t, i) => {
            const anchor = t.key === 'today' || t.key === 'projects';
            const pinAt = tabs.slice(0, i).filter((x) => x.key !== 'today' && x.key !== 'projects').length;
            return (
            <Fragment key={t.key}>
            <button
              type="button"
              className={`topnav__tab ${on === t.key ? 'is-on' : ''} ${anchor ? 'is-anchor' : ''} ${aim && !aim.refusing && aim.at !== null && !anchor && aim.at === pinAt ? 'is-before' : ''} ${aim && !aim.refusing && aim.at !== null && t.key === 'projects' && aim.at >= tabs.length - 2 ? 'is-before' : ''}`}
              aria-current={on === t.key ? 'page' : undefined}
              onClick={() => navigate(t.path)}
              data-drop-list={listIdOf(t.key) ?? undefined}
              data-tab={t.key}
              data-key={t.key}
              {...menu.on(t)}
            >
              {t.icon ? <Icon name={t.icon} /> : <FolderMark color={t.color} icon={t.glyph} size="sm" />}
              <span dir="auto">{t.label}</span>
              {counts[t.key] ? <span className="topnav__count num">{counts[t.key]}</span> : null}
            </button>
            {arranging && !anchor ? (
              <GlyphButton
                icon={G.close}
                label={`Unpin ${t.label}`}
                className="topnav__unpin"
                onClick={() => {
                  const before = pinsOf(hub);
                  setPins(hub, before.filter((k) => k !== t.key));
                  toast(`${t.label} is off the bar`, { undo: () => setPins(hub, before) });
                }}
              />
            ) : null}
            </Fragment>
            );
          })}
        </nav>
        <ArrangeButton on={arranging} className="topnav__arrange" />
        <div className="topnav__end">
          <button type="button" className="topnav__search" onClick={() => openSearch()} aria-label="Search" aria-keyshortcuts="/">
            <Icon name={G.search} className="icon--sm" />
            <span>Search</span>
            <span className="kbd">/</span>
          </button>
          {prefs.ideasTag ? (
            <button type="button" className="topnav__icon" onClick={openIdeas} aria-label={`Ideas${ideas.n ? `, ${ideas.n} open` : ''}`} title="Ideas for Gila Hub">
              <Icon name={G.idea} />
              {ideas.fresh && ideas.partner ? <span className="topnav__dot" style={lineVars(ideas.partner.color)} /> : ideas.n ? <span className="topnav__n num">{ideas.n}</span> : null}
            </button>
          ) : null}
          <button type="button" className={`topnav__us ${route.name === 'settings' ? 'is-on' : ''}`} onClick={() => navigate({ name: 'settings' })} aria-label="Settings" title="Settings">
            <span className="topnav__faces">
              <Avatar member={me} size="sm" />
              {partner ? <Avatar member={partner} size="sm" /> : null}
            </span>
            <SyncDot />
          </button>
        </div>
      </div>
      {menu.node}
    </header>
  );
}

/** How long (ms) the menu waits for the pointer to cross from the tab into it before it closes. */
const MENU_GRACE = 160;

/**
 * A tab with things pinned inside it opens them in a menu while the pointer rests on it (or the
 * keyboard is on it): the phone's fan, hung under the tab. Moving into the menu keeps it; a pick,
 * or the pointer leaving both, closes it. Drawn over the page, since the tabs' strip scrolls and
 * would clip it.
 */
function useTabMenu(tabs: TabDef[]) {
  const hub = useHub();
  const { toast } = useOverlays();
  const inside = inTabsByTab(hub);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const timer = useRef(0);
  const keep = () => clearTimeout(timer.current);
  const later = () => {
    keep();
    timer.current = window.setTimeout(() => setMenu(null), MENU_GRACE);
  };
  useEffect(() => keep, []);
  const show = (key: string, el: HTMLElement) => {
    keep();
    if (!inside.get(key)?.length) return setMenu(null);
    const r = el.getBoundingClientRect();
    setMenu({ key, x: Math.max(8, Math.min(r.left, window.innerWidth - 296)), y: r.bottom + 6 });
  };
  const tab = menu ? tabs.find((t) => t.key === menu.key) : undefined;
  const things = tab ? inside.get(tab.key) : undefined;
  return {
    on: (t: TabDef) => ({
      'aria-haspopup': inside.get(t.key)?.length ? ('menu' as const) : undefined,
      'aria-expanded': inside.get(t.key)?.length ? menu?.key === t.key : undefined,
      onMouseEnter: (e: { currentTarget: HTMLElement }) => show(t.key, e.currentTarget),
      onMouseLeave: later,
      onFocus: (e: { currentTarget: HTMLElement }) => show(t.key, e.currentTarget),
      onBlur: later,
    }),
    node:
      menu && tab && things?.length
        ? createPortal(
            <div
              className="topnav__menu"
              style={{ '--mx': `${menu.x}px`, '--my': `${menu.y}px` } as CSSProperties}
              onMouseEnter={keep}
              onMouseLeave={later}
              onFocus={keep}
              onBlur={later}
            >
              <TabFan
                tab={tab}
                things={things}
                lit={null}
                open
                onGo={(t) => {
                  keep();
                  setMenu(null);
                  navigate(t.path);
                }}
                onOut={(t) => toast(`Taken out of ${tab.label}`, { undo: unpinInTab(hub, tab.key, t.key) })}
              />
            </div>,
            document.body,
          )
        : null,
  };
}
