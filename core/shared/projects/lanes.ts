/**
 * The community's projects as rows of one chart: each project's first and last
 * day, and every dated step as a dot between them. The same calendar-day rules
 * as a single project's steps (./steps.ts), so a step sits on the same day in both.
 */
import { parseDateOnly } from "./schedule";
import { addCalendarDays } from "./timeline";
import { TODAY_ROOM_DAYS, stepDates, stepSpan, type StepEventLike } from "./steps";

export interface LaneProjectLike {
  id: string;
  title?: string | null;
  status?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  completion_date?: string | null;
  parent_event?: string | { title?: string | null } | null;
  parent_project?: string | { id: string; title?: string | null } | null;
  events?: StepEventLike[] | null;
}

export interface LaneDot {
  id: string;
  title: string;
  /** The step's first day: where its dot sits. */
  day: string;
  /** "Dec 17 – 24". */
  dates: string;
}

export interface ProjectLane<P extends LaneProjectLike = LaneProjectLike> {
  project: P;
  id: string;
  title: string;
  start: string;
  end: string;
  dates: string;
  dots: LaneDot[];
  /** Steps completed, of all that are not archived (undated ones too). */
  done: number;
  total: number;
  /** The step this project grew out of. */
  from: string | null;
  /** The project it is a phase of, when that one is listed too: it sits right under it. */
  phaseOf: string | null;
}

const day = (v: string | null | undefined) => (parseDateOnly(v) ? String(v).slice(0, 10) : null);

/** Completed, and its last day well behind today: history, not something on the community's calendar now. */
export const longFinished = (p: { status?: string | null }, end: string | null | undefined, today: string): boolean =>
  p.status === "completed" && !!end && end.slice(0, 10) < addCalendarDays(today, -TODAY_ROOM_DAYS)!;

/** Under each project its phases, which also stretch its line: it runs from its first phase to its last. */
function phasesUnder<P extends LaneProjectLike>(lanes: ProjectLane<P>[], today: string): ProjectLane<P>[] {
  const ids = new Set(lanes.map((l) => l.id));
  const parentOf = (l: ProjectLane<P>) => {
    const p = l.project.parent_project;
    const id = typeof p === "string" ? p : p?.id;
    return id && id !== l.id && ids.has(id) ? id : null;
  };
  return lanes
    .filter((l) => !parentOf(l))
    .map((l) => {
      const phases = lanes.filter((x) => parentOf(x) === l.id).map((x) => ({ ...x, phaseOf: l.title }));
      const start = [l.start, ...phases.map((x) => x.start)].sort()[0]!;
      const end = [l.end, ...phases.map((x) => x.end)].sort().at(-1)!;
      return [phases.length ? { ...l, start, end, dates: stepDates(start, end, today) } : l, ...phases];
    })
    .sort(([a], [b]) => a!.start.localeCompare(b!.start) || a!.end.localeCompare(b!.end))
    .flat();
}

/** The projects with a date anywhere, earliest first. One with none has no place on a calendar. */
export function projectLanes<P extends LaneProjectLike>(projects: readonly P[], today: string): ProjectLane<P>[] {
  const lanes = projects
    .flatMap((project) => {
      const steps = (project.events ?? []).filter((e) => e.status !== "archived");
      const spans = steps.flatMap((e) => {
        const span = stepSpan(e);
        return span ? [{ e, ...span }] : [];
      });
      const days = [
        day(project.start_date),
        day(project.due_date),
        day(project.completion_date),
        ...spans.flatMap((s) => [s.start, s.end]),
      ]
        .filter((d): d is string => !!d)
        .sort();
      if (!days.length) return [];
      const start = days[0]!;
      const end = days[days.length - 1]!;
      const parent = project.parent_event;
      return [
        {
          project,
          id: project.id,
          title: project.title || "Untitled project",
          start,
          end,
          dates: stepDates(start, end, today),
          dots: spans
            .map((s) => ({ id: s.e.id, title: s.e.title || "Untitled step", day: s.start, dates: stepDates(s.start, s.end, today) }))
            .sort((a, b) => a.day.localeCompare(b.day)),
          done: steps.filter((e) => e.status === "completed").length,
          total: steps.length,
          from: (parent && typeof parent === "object" && parent.title) || null,
          phaseOf: null,
        },
      ];
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  return phasesUnder(lanes, today);
}
