/**
 * A project's timeline as STEPS: the one reading of its events (phases and
 * milestones) that the list, the chart beside it, the phone list and the step
 * editor share, so a step is "late" or "next" in all of them or in none.
 *
 * Dates are calendar days (YYYY-MM-DD), compared as written. `today` is passed
 * in (`viewerDay()` in the app), so every rule here is pure.
 */
import { formatCalendarDay } from "../calendar-day";
import { computeEndDate, nextBusinessDay, parseDateOnly } from "./schedule";
import { eventProgress, type EventProgress } from "./timeline";

const MS_DAY = 86_400_000;

export type StepState = "done" | "late" | "current" | "next" | "upcoming" | "undated";

export interface StepEventLike {
  id: string;
  title?: string | null;
  status?: string | null;
  type?: string | null;
  event_date?: string | null;
  end_date?: string | null;
  duration_days?: number | null;
  depends_on?: string | { id: string; title?: string | null } | null;
  approval?: string | null;
  tasks?: { status?: string | null }[] | null;
  spawned_projects?: unknown[] | null;
}

export interface Step<E extends StepEventLike = StepEventLike> {
  event: E;
  id: string;
  title: string;
  /** 1-based place in the list. */
  number: number;
  state: StepState;
  /** "Done", "2 days late", "On hold", "In progress", "Next", "No date"; "" for a plain upcoming step. */
  stateLabel: string;
  /** YYYY-MM-DD, or null when undated. `end` is the last day, included. */
  start: string | null;
  end: string | null;
  /** "Dec 17 – 24", "Dec 28 – Jan 4", "Dec 15"; "" when undated. */
  dates: string;
  /** One day: drawn as a dot, not a bar. */
  isPoint: boolean;
  /** The step it comes after, when that step is in this project. */
  after: { id: string; title: string } | null;
  /** "Needs approval" / "Sent back", when someone has to act on it. */
  approvalLabel: string | null;
  progress: EventProgress | null;
}

/** The viewer's own calendar day, YYYY-MM-DD. */
export function viewerDay(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const day = (v: string | null | undefined): string | null => (parseDateOnly(v) ? String(v).slice(0, 10) : null);
const daysBetween = (a: string, b: string) => Math.round((parseDateOnly(b)!.getTime() - parseDateOnly(a)!.getTime()) / MS_DAY);

export function dependsOnId(e: StepEventLike): string | null {
  const d = e.depends_on;
  return !d ? null : typeof d === "string" ? d : (d.id ?? null);
}

/** The first and last day of a step; a step with a start and no length is one day. */
export function stepSpan(e: StepEventLike): { start: string; end: string } | null {
  const start = day(e.event_date);
  if (!start) return null;
  const end = day(e.end_date) ?? computeEndDate(start, e.duration_days ?? 1) ?? start;
  return { start, end: end < start ? start : end };
}

/** "Dec 17 – 24", "Dec 28 – Jan 4", "Dec 15"; the year is said when it is not `today`'s. */
export function stepDates(start: string | null, end: string | null, today: string): string {
  if (!start) return "";
  const last = end ?? start;
  const year = today.slice(0, 4);
  const opts = (d: string): Intl.DateTimeFormatOptions =>
    d.slice(0, 4) === year ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" };
  if (last === start) return formatCalendarDay(start, opts(start));
  if (last.slice(0, 7) === start.slice(0, 7)) {
    const tail = last.slice(0, 4) === year ? "" : `, ${last.slice(0, 4)}`;
    return `${formatCalendarDay(start, { month: "short", day: "numeric" })} – ${Number(last.slice(8))}${tail}`;
  }
  return `${formatCalendarDay(start, opts(start))} – ${formatCalendarDay(last, opts(last))}`;
}

/**
 * The steps in reading order: dated ones by start day, then the undated ones,
 * which are listed too (hidden, nobody could open one to give it a date).
 * Exactly one step is "next", and only while none is late or in progress
 * before it: the first one still ahead.
 * While the project is on hold its steps are too: one past its date says so,
 * never "late".
 */
export function projectSteps<E extends StepEventLike>(events: readonly E[], today: string, projectStatus?: string | null): Step<E>[] {
  const rows = events
    .filter((e) => e.status !== "archived")
    .map((event, i) => ({ event, i, span: stepSpan(event) }));
  rows.sort((a, b) => {
    if (!a.span || !b.span) return a.span ? -1 : b.span ? 1 : a.i - b.i;
    return a.span.start.localeCompare(b.span.start) || a.span.end.localeCompare(b.span.end) || a.i - b.i;
  });
  const titles = new Map(events.map((e) => [e.id, e.title || "Untitled step"]));
  let nextTaken = false;
  return rows.map(({ event, span }, i) => {
    let state: StepState;
    let stateLabel = "";
    if (event.status === "completed") [state, stateLabel] = ["done", "Done"];
    else if (!span) [state, stateLabel] = ["undated", "No date"];
    else if (span.end < today && projectStatus === "on_hold") [state, stateLabel] = ["upcoming", "On hold"];
    else if (span.end < today) {
      const n = daysBetween(span.end, today);
      [state, stateLabel] = ["late", `${n} ${n === 1 ? "day" : "days"} late`];
    } else if (span.start <= today) [state, stateLabel] = ["current", span.start === span.end ? "Today" : "In progress"];
    else if (!nextTaken) {
      nextTaken = true;
      [state, stateLabel] = ["next", "Next"];
    } else state = "upcoming";
    const dep = dependsOnId(event);
    return {
      event,
      id: event.id,
      title: event.title || "Untitled step",
      number: i + 1,
      state,
      stateLabel,
      start: span?.start ?? null,
      end: span?.end ?? null,
      dates: stepDates(span?.start ?? null, span?.end ?? null, today),
      isPoint: !!span && span.start === span.end,
      after: dep && titles.has(dep) ? { id: dep, title: titles.get(dep)! } : null,
      approvalLabel: event.approval === "needs_approval" ? "Needs approval" : event.approval === "rejected" ? "Sent back" : null,
      progress: eventProgress(event),
    };
  });
}

/** The same steps with the latest at the top; those with no date stay last. */
export function newestFirst<S extends Pick<Step, "start">>(steps: readonly S[]): S[] {
  return [...steps.filter((s) => s.start).reverse(), ...steps.filter((s) => !s.start)];
}

/** The steps `id` may come after: never itself or a step already waiting on it. */
export function possiblePredecessors<E extends StepEventLike>(events: readonly E[], id: string | null): E[] {
  const open = events.filter((e) => e.status !== "archived");
  if (!id) return open;
  const waiting = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of events) {
      const dep = dependsOnId(e);
      if (dep && waiting.has(dep) && !waiting.has(e.id)) {
        waiting.add(e.id);
        grew = true;
      }
    }
  }
  return open.filter((e) => !waiting.has(e.id));
}

/** The first working day after a step ends: the earliest a step that comes after it can start. */
export function earliestStartAfter(e: StepEventLike | null | undefined): string | null {
  const span = e ? stepSpan(e) : null;
  return span ? nextBusinessDay(span.end) : null;
}

export interface StepAxis {
  /** The first day drawn. */
  first: string;
  days: number;
  /** One per month touched, clamped to the axis: "December", "January 2027". */
  months: { key: string; label: string; at: number; days: number }[];
  /** Each Monday's day offset and number, for the fine ticks. */
  weeks: { at: number; label: string }[];
}

/** Days after its last step that finished work still has today on its calendar. */
export const TODAY_ROOM_DAYS = 60;

/**
 * Whether today belongs on a calendar of these dates: not when all of it is
 * finished and long past, where the years since would be all there is to see.
 */
export function todayInView(steps: readonly (Pick<Step, "start" | "end"> & { state?: StepState })[], today: string, finished = steps.every((s) => !s.start || s.state === "done")): boolean {
  const last = steps.flatMap((s) => s.end ?? s.start ?? []).sort().at(-1);
  return !finished || !last || daysBetween(last, today) <= TODAY_ROOM_DAYS;
}

/** The chart's days: every dated step, and today unless left out, with a little room either side. */
export function stepAxis(steps: readonly Pick<Step, "start" | "end">[], today: string, withToday = true): StepAxis {
  const all = [withToday ? today : null, ...steps.flatMap((s) => [s.start, s.end])].filter((d): d is string => !!d).sort();
  if (!all.length) all.push(today);
  const from = parseDateOnly(all[0])!.getTime() - 3 * MS_DAY;
  const days = Math.round((parseDateOnly(all[all.length - 1])!.getTime() - from) / MS_DAY) + 1 + 5;
  const months: StepAxis["months"] = [];
  const weeks: StepAxis["weeks"] = [];
  for (let at = 0; at < days; at++) {
    const d = new Date(from + at * MS_DAY);
    const key = d.toISOString().slice(0, 7);
    const last = months[months.length - 1];
    if (last?.key === key) last.days++;
    else {
      const name = d.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
      months.push({ key, label: key.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${key.slice(0, 4)}`, at, days: 1 });
    }
    if (d.getUTCDay() === 1) weeks.push({ at, label: String(d.getUTCDate()) });
  }
  return { first: new Date(from).toISOString().slice(0, 10), days, months, weeks };
}

/** A day's offset on the axis, in days from its left edge. */
export function axisDay(axis: Pick<StepAxis, "first">, date: string): number {
  return daysBetween(axis.first, date);
}
