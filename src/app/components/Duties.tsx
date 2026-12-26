import { tourDone, tourList, tourWatch } from '../tour';
import { updateReady } from '../update';
import { useEffect } from 'react';
import { afterTick } from '../notify';
import { sendOffer, takeMail, type FromMail } from '../mail';
import { markFresh } from '../ui/fresh';
import { watchActivity } from '../activity';
import { putOff } from '../tick';
import { announce, sawItHappen, useArrivalWatch, type Arrival } from './Arrivals';
import { openSearch } from '../search';
import { ShortcutsSheet, useHistory } from '../undo';
import { quietly } from '../../core/history';
import { useHub, useRt } from '../context';
import { usePrefs } from '../usePrefs';
import { LocalReminders, ReminderSync } from '../reminders';
import { navigate, useRoute } from '../router';
import { NewFolderSheet } from './NewFolderSheet';
import { swContainer, updateBadge } from '../runtime';
import { useOverlays } from '../ui/overlays';
import { lightVar } from '../ui/primitives';
import { haptic } from '../ui/haptics';
import { setCursors } from '../ui/cursors';
import { tabsOf } from '../tabs';
import { todayRef, todayView } from '../views';
import { useAdd } from './AddMenu';

/** Background duties: my color, badge, reminders, sync wake-ups, keyboard. */
export function Duties() {
  const rt = useRt();
  const hub = useHub();
  const prefs = usePrefs();
  const { toast, openSheet } = useOverlays();
  const add = useAdd();
  const route = useRoute();
  const me = hub.me();
  useArrivalWatch(hub);
  // What I add and tick off here, told to my person.
  useEffect(() => watchActivity(rt), [rt]);

  // Start here: tick off what the data shows was done; when it's all done, bow out.
  useEffect(() => {
    if (!tourWatch(hub)) return;
    const list = tourList(hub);
    if (!list) return;
    quietly(hub.store, () => hub.updateList(list.id, { archived: true }));
    toast('You know your way around', { action: { label: 'Keep it', run: () => hub.updateList(list.id, { archived: false }) } });
  });
  useEffect(() => {
    const onScrub = () => tourDone(hub, 'bar');
    window.addEventListener('gila:scrubbed', onScrub);
    return () => window.removeEventListener('gila:scrubbed', onScrub);
  }, [hub]);

  const partnerColor = hub.partner()?.color;
  useEffect(() => {
    if (!me) return;
    const root = document.documentElement.style;
    root.setProperty('--me', `var(--${me.color})`);
    // Icons light up in my color; my partner's things carry theirs (docs/03, Icons).
    root.setProperty('--me-light', lightVar(me.color));
    root.setProperty('--them', partnerColor ? lightVar(partnerColor) : 'var(--tile-2)');
    // The mouse wears our hands, lit in my colour.
    setCursors(lightVar(me.color));
  }, [me?.color, me, partnerColor]);

  useEffect(() => {
    void updateBadge(todayView(hub, todayRef()).dueCount, prefs.badge);
  });

  useEffect(() => {
    const reminders = new ReminderSync(rt);
    const local = new LocalReminders(hub, (r) => {
      // Already done (from the notification itself, maybe): nothing to say.
      const id = /^\/i\/([A-Za-z0-9]+)/.exec(r.note.url ?? '')?.[1];
      if (id && hub.item(id)?.done) return;
      // Only while I'm looking; in the background the phone's own notification says it.
      if (sawItHappen(r.at)) announce({ ...r.note, kind: r.note.kind ?? 'reminder' });
      // With a relay, push already delivers the system notification.
      if (!rt.relay && 'Notification' in window && Notification.permission === 'granted') {
        void swContainer()?.getRegistration().then((reg) => reg?.showNotification(r.note.title, { body: r.note.body, tag: r.note.tag, data: { url: r.note.url } }));
      }
    });
    const run = () => {
      reminders.schedule();
      local.refresh();
    };
    run();
    const off = rt.store.subscribe(run);
    const offRelay = rt.onRelay(run);
    quietly(hub.store, () => hub.autoArchive());
    try {
      if (!localStorage.getItem('gila-hub:project-icons')) {
        quietly(hub.store, () => hub.fillIcons());
        localStorage.setItem('gila-hub:project-icons', '1');
      }
    } catch {
      /* storage blocked: next time */
    }
    const timer = setInterval(() => {
      quietly(hub.store, () => hub.autoArchive());
      local.refresh();
    }, 15 * 60_000);
    return () => {
      off();
      offRelay();
      local.stop();
      clearInterval(timer);
    };
  }, [rt, hub, toast]);

  // What we sent the hub's WhatsApp contact: added as soon as the hub says there's some.
  useEffect(() => {
    const collect = (done?: (added: FromMail[]) => void) =>
      void takeMail(rt)
        .then((added) => {
          done?.(added);
          const mine = added.filter((a) => a.from === hub.meId && a.fresh);
          if (!mine.length) return;
          markFresh(mine[0].id);
          const made = mine.filter((a) => a.made);
          toast(`From WhatsApp: ${mine.length === 1 ? mine[0].title : `${mine.length} things`}`, {
            ...(made.length === mine.length ? { undo: () => made.forEach((a) => hub.delete(a.id)) } : {}),
          });
        })
        .catch(() => {
          /* offline: the hub says so again when it's back */
        });
    const listen = () => rt.sync?.whenMail(() => collect());
    listen();
    const off = rt.onRelay(listen);
    // A phone's push, while a page is open: it's asked to do it, and says it will.
    const sw = swContainer();
    const onMail = (e: MessageEvent) => {
      if (e.data?.type !== 'mail') return;
      e.ports[0]?.postMessage({ yes: true });
      collect((added) => e.ports[0]?.postMessage({ added }));
    };
    sw?.addEventListener('message', onMail);
    return () => {
      rt.sync?.whenMail(null);
      off();
      sw?.removeEventListener('message', onMail);
    };
  }, [rt, hub, toast]);

  // The folders I offer in WhatsApp, kept as they're called now.
  const offers = !!prefs.whatsapp;
  useEffect(() => {
    if (!offers) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Only once it's all here: a folder that hasn't arrived isn't one taken away.
        void rt.sync?.whenCaughtUp().then(() => sendOffer(rt)).catch(() => {});
      }, 1500);
    };
    send();
    const offStore = rt.store.subscribe(send);
    const offRelay = rt.onRelay(send);
    return () => {
      clearTimeout(timer);
      offStore();
      offRelay();
    };
  }, [rt, offers]);

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible') void rt.ensureSync();
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    const relayRetry = setInterval(() => !rt.relay && void rt.ensureSync(), 60_000);
    const onSwMessage = (e: MessageEvent) => {
      if (e.data?.type === 'navigate' && typeof e.data.url === 'string') navigate(e.data.url);
      // A notification's own buttons, tapped while the app sits in the background: done here, quietly.
      if (e.data?.type === 'act' && typeof e.data.id === 'string') {
        const it = rt.hub.item(e.data.id);
        const act = e.data.act;
        if (!it) return;
        if ((act === 'done' || act === 'ok') && !it.done && rt.hub.canEdit(it)) {
          rt.hub.toggle(it.id);
          afterTick(rt, rt.hub, it.id);
          toast(`✓ ${it.title}`);
        } else if (act === 'later') putOff(rt.hub, toast, it);
        else if (act === 'onit') rt.hub.setOngoing(it.id, true);
      }
      // A push while I'm looking: in the app, not over it. Several at once come as one.
      if (e.data?.type === 'push') {
        const notes: Arrival[] = Array.isArray(e.data.notes) ? e.data.notes : e.data.note ? [e.data.note] : [];
        if (notes.length > 1 && e.data.brief?.title) announce({ kind: 'brief', title: e.data.brief.title, body: e.data.brief.body, url: '/' });
        else for (const n of notes) if (n?.title) announce(n);
      }
    };
    const sw = swContainer();
    sw?.addEventListener('message', onSwMessage);
    return () => {
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      clearInterval(relayRetry);
      sw?.removeEventListener('message', onSwMessage);
    };
  }, [rt, toast]);

  useEffect(() => {
    const onUpdate = () => toast('A new version is ready', { action: { label: 'Refresh', run: () => location.reload() }, ms: 120_000 });
    // It may have been found before this screen was up (the check runs at launch).
    if (updateReady()) onUpdate();
    window.addEventListener('gila:update', onUpdate);
    return () => window.removeEventListener('gila:update', onUpdate);
  }, [toast]);

  // Undo and redo: anywhere but in a field (there the field's own undo works on its text).
  const history = useHistory(hub);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (!mod || e.altKey || !(k === 'z' || k === 'y')) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      const redo = k === 'y' || e.shiftKey;
      const ok = redo ? history.redo() : history.undo();
      haptic('select');
      if (!ok) toast(redo ? 'Nothing to redo' : 'Nothing to undo');
      else
        toast(redo ? 'Done again' : 'Undone', {
          action: { label: redo ? 'Undo' : 'Redo', run: () => void (redo ? history.undo() : history.redo()) },
        });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [history, toast]);

  useEffect(() => {
    let g = 0;
    // Walking the tasks on the page with the keyboard: which row is lit (by its place and its id:
    // a row that redraws loses the mark, and the next key finds it again).
    let lit: { n: number; id?: string } | null = null;
    const rows = () => [...document.querySelectorAll<HTMLElement>('li.row[data-id]')].filter((el) => !el.closest('.sheet, .searchlayer, .lift, .dragwrap, .dragout') && el.offsetParent !== null);
    const unlight = () => {
      document.querySelector('li.row.is-lit')?.classList.remove('is-lit');
      lit = null;
    };
    const litRow = (all = rows()): HTMLElement | undefined => {
      if (!lit) return undefined;
      return all.find((el) => el.classList.contains('is-lit')) ?? all.find((el) => el.dataset.id === lit!.id);
    };
    const step = (by: number) => {
      const all = rows();
      if (!all.length) return;
      const now = litRow(all);
      const at = now ? all.indexOf(now) : lit ? Math.min(lit.n, all.length) - (by > 0 ? 1 : 0) : by > 0 ? -1 : all.length;
      const next = all[Math.max(0, Math.min(all.length - 1, at + by))];
      document.querySelector('li.row.is-lit')?.classList.remove('is-lit');
      next.classList.add('is-lit');
      next.scrollIntoView({ block: 'nearest' });
      lit = { n: all.indexOf(next), id: next.dataset.id };
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Search, from anywhere (a field too), as most apps have it.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && !document.querySelector('.sheet')) {
        e.preventDefault();
        openSearch();
        return;
      }
      if (t.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '?') {
        e.preventDefault();
        if (!document.querySelector('.sheet')) openSheet((close) => <ShortcutsSheet onClose={close} />);
        return;
      }
      // Not under a sheet, nor in an edit mode (Arrange the bar): keys there belong to it.
      if (document.querySelector('.sheet') || document.documentElement.classList.contains('is-editing')) return;
      // G, then a letter: go somewhere.
      if (performance.now() - g < 1200) {
        g = 0;
        const to = { t: { name: 'today' }, f: { name: 'lists' }, s: { name: 'settings' } }[e.key.toLowerCase()] as Parameters<typeof navigate>[0] | undefined;
        if (to) {
          e.preventDefault();
          navigate(to);
          return;
        }
      }
      if (e.key === 'g' || e.key === 'G') {
        g = performance.now();
        return;
      }
      // The tasks on the page: ↓ ↑ (or J K) walk them; Enter opens the one lit, X or Space ticks
      // it, U flips urgent.
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === 'ArrowDown' || key === 'j' || key === 'ArrowUp' || key === 'k') {
        if (!rows().length) return;
        e.preventDefault();
        step(key === 'ArrowDown' || key === 'j' ? 1 : -1);
        return;
      }
      const row = litRow();
      if (row && (key === 'Enter' || key === ' ' || key === 'x' || key === 'u')) {
        // (A button holding the focus takes Enter and Space itself.)
        if ((key === 'Enter' || key === ' ') && t.closest('button, a, [role="button"]')) return;
        e.preventDefault();
        if (key === 'Enter') {
          unlight();
          // (A subtask's row is written in when clicked: its › is what opens it.)
          (row.querySelector<HTMLElement>(':scope > .row__open') ?? row).click();
        } else if (key === 'u') {
          const item = hub.item(row.dataset.id);
          if (item && hub.canEdit(item)) toast(item.urgent ? 'Not urgent' : 'Urgent', { undo: hub.updateItem(item.id, { urgent: !item.urgent }) });
        } else row.querySelector<HTMLElement>(':scope > .check')?.click();
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        openSearch();
      } else if (e.key === 'N' && e.shiftKey) {
        // A folder, where the + would make it: inside the folder I'm in.
        e.preventDefault();
        const inside = route.name === 'list' ? route.id : route.name === 'shop' ? hub.shopRoot()?.id : undefined;
        openSheet((close) => <NewFolderSheet onClose={close} parentId={inside} />);
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        add();
      } else if (/^[1-9]$/.test(e.key)) {
        const t = tabsOf(hub)[+e.key - 1];
        if (t) navigate(t.path);
      }
    };
    // A hand on the page takes over from the keys.
    window.addEventListener('pointerdown', unlight, true);
    window.addEventListener('keydown', onKey);
    return () => {
      unlight();
      window.removeEventListener('pointerdown', unlight, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [add, hub, openSheet, toast, route.name, route.name === 'list' || route.name === 'item' ? route.id : '']);

  return null;
}
