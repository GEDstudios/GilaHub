import type { Hub } from '../core/hub';
import { addDays, atLocal, humanDate, today } from '../core/dates';
import type { Item, List, Scope } from '../core/model';
import { api } from '../core/session';
import { isFlexible, nextDue } from '../smart/recurrence';
import { askAbout, weekOf } from '../smart/questions';
import { use24h } from './prefs';
import { sealNote, type NotePayload, type Runtime } from './runtime';
import { whenText } from './labels';
import { G, G_TEXT } from './ui/glyphs';

interface ReminderSpec {
  id: string;
  at: number;
  members: string[];
  scope: Scope;
  note: NotePayload;
}

/** Who should hear about this item? Never the partner for private things. */
function whoToRemind(hub: Hub, item: Item, scope: Scope): string[] {
  if (scope.startsWith('p:')) return [scope.slice(2)];
  const owner = hub.ownerOf(item);
  if (owner) return [owner];
  const all = hub.members().map((m) => m.id);
  if (item.assignee === 'turns') return item.turn ? [item.turn] : all;
  if (item.assignee && item.assignee !== 'both') return [item.assignee];
  return all;
}

/** Again until done: how many nags ahead are set at a time, and how far ahead at most. */
const NAGS_AHEAD = 6;
/** On a rhythm of minutes or hours: this many ahead (opening the app, or acting on one, sets the next). */
const NAGS_AHEAD_SHORT = 24;
const NAG_HORIZON = 120 * 86_400_000;

/** The time of day a reminder comes when a task has a day and no time: each person's own (Settings). */
export const DEFAULT_REMIND_AT = '09:00';
const dayTimeOf = (hub: Hub, member: string) => hub.member(member)?.remindAt || DEFAULT_REMIND_AT;

function reminderTime(item: Item, due: string, dayTime = DEFAULT_REMIND_AT): number {
  return atLocal(due, item.dueTime || dayTime) - (item.remind ?? 0) * 60_000;
}

/** How far ahead the daily question pushes are set: the next two weeks (opening the app sets more). */
const QUESTION_DAYS = 14;

/**
 * The week's question, every day at each one's own time of day until they've answered it: on
 * Sunday it's new; on the days after, it says so when the other has answered already ("Answer to
 * reveal Hila's answer"). Set for the next two weeks, one person at a time.
 */
function weeklyQuestions(hub: Hub, now: number): ReminderSpec[] {
  const out: ReminderSpec[] = [];
  const members = hub.members();
  if (members.length < 2) return out;
  const start = today(new Date(now));
  for (let k = 0; k < QUESTION_DAYS; k++) {
    const day = addDays(start, k);
    const week = weekOf(day);
    for (const m of members) {
      const other = members.find((o) => o.id !== m.id);
      if (!other || m.questionAlerts === false || hub.answerOf(week, m.id)) continue;
      const at = atLocal(day, dayTimeOf(hub, m.id));
      if (at < now - 60_000) continue;
      const title = day === week ? 'Our question this week' : hub.answerOf(week, other.id) ? `Answer to reveal ${other.name}’s answer` : 'Our question is waiting for you';
      out.push({
        id: `q:${day}:${m.id}`,
        at,
        members: [m.id],
        scope: 'h',
        note: {
          title,
          body: askAbout(hub.weekQuestion(week), other.name),
          url: '/',
          tag: `q-${week}`,
          kind: 'question',
          face: { c: other.color, i: `i:${G.question}` },
        },
      });
    }
  }
  return out;
}

export function desiredReminders(hub: Hub, now = Date.now()): ReminderSpec[] {
  const out: ReminderSpec[] = weeklyQuestions(hub, now);
  const lists = new Map<string, List>(hub.lists().map((l) => [l.id, l]));
  for (const item of hub.store.all('item')) {
    if (item.remind === null || item.remind === undefined || !item.due || item.done || item.paused || item.archived) continue;
    const list = lists.get(item.listId);
    if (!list) continue;
    const scope = hub.store.scopeOf('item', item.id);
    // Its picture on the phone: its folder's colour, with the folder's own icon if it has one
    // (a plain folder leaves it to the bell).
    const icon = (list.icon ?? '').trim();
    const face = { c: list.color, ...(icon && icon !== 'i:folder' ? { i: icon } : {}) };
    const everyone = whoToRemind(hub, item, scope);
    // With a time, one reminder for all; with only a day, each of us at our own time of day.
    const byTime = new Map<string, string[]>();
    for (const m of everyone) {
      const t = item.dueTime ? '' : dayTimeOf(hub, m);
      byTime.set(t, [...(byTime.get(t) ?? []), m]);
    }
    if (!byTime.size) byTime.set(item.dueTime ? '' : DEFAULT_REMIND_AT, []);
    const several = byTime.size > 1;
    for (const [dayTime, members] of byTime) {
      const sfx = several ? `@${dayTime.replace(':', '')}` : '';
      const dues = [item.due];
      if (item.repeat && !isFlexible(item.repeat)) {
        let d = item.due;
        for (let i = 0; i < 3; i++) dues.push((d = nextDue(item.repeat, d, d)));
      }
      dues.forEach((due, i) => {
        const at = reminderTime(item, due, dayTime || DEFAULT_REMIND_AT);
        if (at < now - 60_000) return;
        const when = whenText(due, item.dueTime, today(), use24h());
        out.push({
          id: `${item.id}.${i}${sfx}`,
          at,
          members,
          scope,
          note: {
            title: `${item.urgent ? `${G_TEXT.urgent} ` : ''}${item.title}`,
            body: `${when} · ${list.name}`,
            url: `/i/${item.id}`,
            tag: item.id,
            kind: 'reminder',
            later: hub.laterKind(item) === 'hour' ? 'hour' : 'day',
            face,
          },
        });
      });
      const again = (id: string, at: number): ReminderSpec => ({
        id,
        at,
        members,
        scope,
        note: {
          title: `${item.urgent ? `${G_TEXT.urgent} ` : ''}${item.title}`,
          body: `Still to do · was due ${humanDate(item.due!)} · ${list.name}`,
          url: `/i/${item.id}`,
          tag: item.id,
          kind: 'reminder',
          later: hub.laterKind(item) === 'hour' ? 'hour' : 'day',
          face,
        },
      });
      // Again until done: the next few times on its rhythm after the first, while it's still open.
      // On a repeating task, for the time that's due now (a day its next time is due has that reminder already).
      const mins = item.nag?.type === 'interval' ? item.nag.mins : undefined;
      if (item.nag && mins) {
        // Shorter than a day: every so many minutes from the first one, for the next while.
        const first = reminderTime(item, item.due, dayTime || DEFAULT_REMIND_AT);
        const gap = Math.max(5, mins) * 60_000;
        const from = Math.max(1, Math.ceil((now - 60_000 - first) / gap));
        for (let k = from; k < from + NAGS_AHEAD_SHORT; k++) out.push(again(`${item.id}.m${first + k * gap}${sfx}`, first + k * gap));
      } else if (item.nag) {
        const own = new Set(dues);
        const rule = item.nag.type === 'interval' ? { ...item.nag, from: 'schedule' as const } : item.nag;
        let d = item.due;
        let n = 0;
        for (let guard = 0; guard < 3000 && n < NAGS_AHEAD; guard++) {
          d = nextDue(rule, d, d);
          const at = reminderTime(item, d, dayTime || DEFAULT_REMIND_AT);
          if (at > now + NAG_HORIZON) break;
          if (at < now - 60_000 || own.has(d)) continue;
          n++;
          out.push(again(`${item.id}.n${d}${sfx}`, at));
        }
      }
    }
  }
  return out;
}

/** Mirrors the desired reminder set onto the relay (sealed), sending only changes. */
export class ReminderSync {
  private sent = new Map<string, string>();
  private loaded = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(private readonly rt: Runtime) {}

  schedule(delay = 2500): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  async run(): Promise<void> {
    if (!this.rt.relay || this.running) return;
    this.running = true;
    try {
      if (!this.loaded) {
        const saved = await this.rt.persistence.getMeta<Record<string, string>>('reminders');
        this.sent = new Map(Object.entries(saved ?? {}));
        this.loaded = true;
      }
      const want = desiredReminders(this.rt.hub);
      const keep = new Set<string>();
      const upsert: Array<{
        id: string;
        at: number;
        members: string[];
        payload: string;
      }> = [];
      const fps = new Map<string, string>();
      for (const r of want) {
        const fp = `${r.at}|${r.members.join(',')}|${r.note.title}|${r.note.body}|${r.note.kind ?? ''}|${r.note.later ?? ''}|${r.note.face?.c ?? ''}|${r.note.face?.i ?? ''}`;
        keep.add(r.id);
        fps.set(r.id, fp);
        if (this.sent.get(r.id) !== fp)
          upsert.push({
            id: r.id,
            at: r.at,
            members: r.members,
            payload: await sealNote(this.rt, r.note, r.scope),
          });
      }
      const remove = [...this.sent.keys()].filter((id) => !keep.has(id));
      if (!upsert.length && !remove.length) return;
      await api(this.rt.session, 'reminders', {
        method: 'POST',
        body: JSON.stringify({ upsert, remove }),
      });
      for (const id of remove) this.sent.delete(id);
      for (const u of upsert) this.sent.set(u.id, fps.get(u.id)!);
      await this.rt.persistence.commit({
        meta: { reminders: Object.fromEntries(this.sent) },
      });
    } catch {
      // Offline or relay hiccup — try again later.
      this.schedule(30_000);
    } finally {
      this.running = false;
    }
  }
}

/** While the app is open, fire due reminders locally too (covers local-only mode). */
export class LocalReminders {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private fired = new Set<string>();

  constructor(
    private readonly hub: Hub,
    private readonly onFire: (r: ReminderSpec) => void,
  ) {}

  refresh(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const now = Date.now();
    for (const r of desiredReminders(this.hub, now)) {
      const delay = r.at - now;
      if (delay < 0 || delay > 12 * 3600_000 || this.fired.has(r.id)) continue;
      if (!r.members.includes(this.hub.meId)) continue;
      this.timers.set(
        r.id,
        setTimeout(() => {
          this.fired.add(r.id);
          this.onFire(r);
        }, delay),
      );
    }
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
