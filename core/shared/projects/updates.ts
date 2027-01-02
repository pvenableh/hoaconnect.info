/**
 * "Tell residents about this?" (docs/plan-contract-to-project.md §6.6): which
 * moments on a project are worth telling, asked once each, and the plain draft
 * for one. Pure; `today` is passed in.
 *
 * The caller hands over one project's own facts: never its parent or phases,
 * so nothing about a hidden one can reach a draft. No money, step cost,
 * description or vendor is read, and a name that carries a price, an email or
 * a phone number is replaced by plain words.
 *
 * What was asked, and the dates last told, are `hoa_projects.update_asked`. A
 * date "moved" when it is more than 7 days from the one stored there. The first
 * look at a project stores what it finds: what happened more than 14 days
 * before counts as already told, so old projects do not all ask at once.
 */
import { formatCalendarDay } from "../calendar-day";
import { FINISH_TITLE, START_TITLE, staffStep } from "./phases";
import { computeEndDate, parseDateOnly } from "./schedule";

const MS_DAY = 86_400_000;
/** A date must move by more than this to be worth telling. */
export const MOVED_DAYS = 7;
/** On the first look, what is older than this was never news. */
export const RECENT_DAYS = 14;

export interface UpdateProjectFacts {
  title?: string | null;
  status?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  completion_date?: string | null;
  date_created?: string | null;
}

export interface UpdateStepFacts {
  id: string;
  title?: string | null;
  status?: string | null;
  type?: string | null;
  kind_hint?: string | null;
  is_milestone?: boolean | null;
  event_date?: string | null;
  end_date?: string | null;
  duration_days?: number | null;
}

export interface UpdateFacts {
  project: UpdateProjectFacts;
  steps: readonly UpdateStepFacts[];
}

export interface AskedState {
  /** Moment keys already answered, or past before anyone was asked. */
  seen: string[];
  /** The date last told for `start`, `due`, and each step that can move. */
  dates: Record<string, string>;
}

export interface UpdateMoment {
  key: string;
  kind: "made" | "done" | "moved" | "completed";
  /** The one quiet line. */
  question: string;
  subject: string;
  /** Three short sentences, as the composer stores words. */
  html: string;
}

const day = (v: string | null | undefined): string | null => (parseDateOnly(v) ? String(v).slice(0, 10) : null);
const daysBetween = (a: string, b: string) => Math.round((parseDateOnly(b)!.getTime() - parseDateOnly(a)!.getTime()) / MS_DAY);
const say = (d: string) => formatCalendarDay(d, { month: "long", day: "numeric", year: "numeric" });

/** A price, an email address or a phone number. */
const PRIVATE = /[$€£]\s?\d|\b\d[\d,.]*\s?(dollars|usd)\b|\b\d{1,3}(,\d{3})+(\.\d{2})?\b|\S+@\S+\.\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/i;
/** Does a name say a price or how to reach someone? Residents must not be shown one that does. */
export const saysPrivate = (text: string | null | undefined): boolean => PRIVATE.test(String(text ?? ""));
const safe = (title: string | null | undefined, otherwise: string): string => {
  const t = String(title ?? "").trim();
  return t && !saysPrivate(t) ? t : otherwise;
};
/** The wizard's own names for the first and last day of the work are labels: they do not read inside a sentence. */
const ownDay = (s: UpdateStepFacts | undefined): "start" | "due" | null =>
  s?.kind_hint === "start" && s.title?.trim() === START_TITLE ? "start" : s?.kind_hint === "finish" && s.title?.trim() === FINISH_TITLE ? "due" : null;
const projectName = (p: UpdateProjectFacts) => safe(p.title, "a community project");

/** A step residents would want to hear is finished: never a payment, warranty or notice date. */
function bigStep(s: UpdateStepFacts): boolean {
  if (s.kind_hint) return s.kind_hint === "milestone" || s.kind_hint === "finish";
  return !!s.is_milestone || s.type === "milestone";
}
const movable = (s: UpdateStepFacts) => bigStep(s) || s.kind_hint === "start";
/** Never one that is the staff's: a draft must not name a payment or the last day to give notice. */
const liveSteps = (f: UpdateFacts) => f.steps.filter((s) => s.status !== "archived" && !staffStep(s));
const stepEnd = (s: UpdateStepFacts): string | null => {
  const start = day(s.event_date);
  return day(s.end_date) ?? (start ? (computeEndDate(start, s.duration_days ?? 1) ?? start) : null);
};

/** The dates that can move, as they stand. */
function currentDates(f: UpdateFacts): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (ref: string, v: string | null | undefined) => {
    const d = day(v);
    if (d) out[ref] = d;
  };
  put("start", f.project.start_date);
  put("due", f.project.due_date);
  for (const s of liveSteps(f)) if (movable(s) && s.status !== "completed") put(s.id, s.event_date);
  return out;
}

export function readAsked(raw: unknown): AskedState | null {
  let v: any = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== "object" || !Array.isArray(v.seen)) return null;
  const dates: Record<string, string> = {};
  for (const [k, d] of Object.entries(v.dates && typeof v.dates === "object" ? v.dates : {})) {
    const on = day(d as string);
    if (on) dates[k] = on;
  }
  return { seen: v.seen.filter((k: unknown) => typeof k === "string"), dates };
}

function seed(f: UpdateFacts, today: string): AskedState {
  const old = (d: string | null) => !d || daysBetween(d, today) > RECENT_DAYS;
  const p = f.project;
  const seen: string[] = [];
  if (old(day(p.date_created))) seen.push("made");
  if (p.status === "completed" && old(day(p.completion_date))) seen.push("completed");
  for (const s of liveSteps(f)) if (bigStep(s) && s.status === "completed" && old(stepEnd(s))) seen.push(`done:${s.id}`);
  return { seen, dates: currentDates(f) };
}

const paragraphs = (lines: string[]) =>
  lines.map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("");
const FOLLOW = "You can follow its progress on the Projects page.";

/** The news that there is a project. */
export function madeMoment(f: UpdateFacts, today: string): UpdateMoment {
  const name = projectName(f.project);
  const start = day(f.project.start_date);
  const due = day(f.project.due_date);
  const when = start
    ? start > today
      ? `Work is planned to start on ${say(start)}.`
      : `Work started on ${say(start)}.`
    : due && due >= today
      ? `We expect it to be finished by ${say(due)}.`
      : "We will share the dates once they are set.";
  return {
    key: "made",
    kind: "made",
    question: start && start > today ? `Tell residents ${name} starts ${say(start)}?` : `Tell residents about ${name}?`,
    subject: `New project: ${name}`,
    html: paragraphs([`We have a new project: ${name}.`, when, FOLLOW]),
  };
}

/**
 * What Tell Residents on the wizard's finish screen drafts. A paper can join a
 * project residents have known for a while: that one is not called new.
 */
export function wizardMoment(f: UpdateFacts, today: string): UpdateMoment {
  const made = madeMoment(f, today);
  const created = day(f.project.date_created);
  if (!created || daysBetween(created, today) <= RECENT_DAYS) return made;
  const name = projectName(f.project);
  return { ...made, question: `Tell residents about ${name}?`, subject: `Update: ${name}`, html: made.html.replace("We have a new project: ", "Here is an update on our project: ") };
}

function completedMoment(f: UpdateFacts): UpdateMoment {
  const name = projectName(f.project);
  const on = day(f.project.completion_date);
  return {
    key: "completed",
    kind: "completed",
    question: `Tell residents ${name} is complete?`,
    subject: `Complete: ${name}`,
    html: paragraphs([
      `The work is complete: ${name}.`,
      on ? `It was finished on ${say(on)}. Thank you for your patience.` : "Thank you for your patience while the work was done.",
      "You can see the record on the Projects page.",
    ]),
  };
}

function doneMoment(f: UpdateFacts, step: UpdateStepFacts, today: string): UpdateMoment {
  const name = projectName(f.project);
  const title = ownDay(step) === "due" ? "The work" : safe(step.title, "A step");
  const next = liveSteps(f)
    .filter((s) => s.status !== "completed" && movable(s) && (day(s.event_date) ?? "") >= today)
    .sort((a, b) => day(a.event_date)!.localeCompare(day(b.event_date)!))[0];
  const due = day(f.project.due_date);
  const nextDay = ownDay(next);
  const ahead = next
    ? `Next on the schedule is ${nextDay === "start" ? "the start of the work" : nextDay === "due" ? "the end of the work" : safe(next.title, "the next step")}, on ${say(day(next.event_date)!)}.`
    : due && due >= today
      ? `We expect the project to be finished by ${say(due)}.`
      : "We will share the next date once it is set.";
  return {
    key: `done:${step.id}`,
    kind: "done",
    question: `Tell residents ${title === "The work" ? "the work" : title} is done?`,
    subject: `${name}: ${title} is done`,
    html: paragraphs([`${title} is now done, part of our project: ${name}.`, ahead, FOLLOW]),
  };
}

function movedMoment(f: UpdateFacts, ref: string, from: string, to: string): UpdateMoment {
  const name = projectName(f.project);
  const step = liveSteps(f).find((s) => s.id === ref);
  const which = ref === "start" || ref === "due" ? ref : ownDay(step);
  const what = which === "start" ? "The start" : which === "due" ? "The finish" : safe(step?.title, "A step");
  const later = to > from ? "later" : "sooner";
  return {
    key: `moved:${ref}:${to}`,
    kind: "moved",
    question: `Tell residents ${which ? `${what.toLowerCase()} of ${name}` : what} moved to ${say(to)}?`,
    subject: `New date: ${name}`,
    html: paragraphs([
      `${what} has a new date in our project: ${name}.`,
      `It was ${say(from)} and is now ${say(to)}, which is ${later} than planned.`,
      FOLLOW,
    ]),
  };
}

/** Every moment waiting, the one to ask about first. */
function waiting(f: UpdateFacts, state: AskedState, today: string): UpdateMoment[] {
  const seen = new Set(state.seen);
  // A finished project has one piece of news.
  if (f.project.status === "completed") return seen.has("completed") ? [] : [completedMoment(f)];
  const out: UpdateMoment[] = [];
  if (!seen.has("made")) out.push(madeMoment(f, today));
  const moved = Object.entries(currentDates(f))
    .filter(([ref, to]) => state.dates[ref] && Math.abs(daysBetween(state.dates[ref]!, to)) > MOVED_DAYS)
    .sort((a, b) => a[1].localeCompare(b[1]));
  // A step's own date says more than the project's, when both moved to the same day.
  const stepDays = new Set(moved.filter(([ref]) => ref !== "start" && ref !== "due").map(([, to]) => to));
  for (const [ref, to] of moved) {
    if ((ref === "start" || ref === "due") && stepDays.has(to)) continue;
    out.push(movedMoment(f, ref, state.dates[ref]!, to));
  }
  const done = liveSteps(f)
    .filter((s) => bigStep(s) && s.status === "completed" && !seen.has(`done:${s.id}`))
    .sort((a, b) => (stepEnd(b) ?? "").localeCompare(stepEnd(a) ?? ""));
  for (const s of done) out.push(doneMoment(f, s, today));
  return out;
}

/**
 * The moment to ask about now, or null, and the state to keep: `changed` when
 * it differs from what is stored (a first look, or a date not yet on file).
 */
export function checkUpdates(f: UpdateFacts, stored: unknown, today: string): { moment: UpdateMoment | null; state: AskedState; changed: boolean } {
  const held = readAsked(stored);
  let state = held ?? seed(f, today);
  let changed = !held;
  const fresh = Object.entries(currentDates(f)).filter(([ref]) => !(ref in state.dates));
  if (fresh.length) {
    state = { seen: state.seen, dates: { ...state.dates, ...Object.fromEntries(fresh) } };
    changed = true;
  }
  return { moment: waiting(f, state, today)[0] ?? null, state, changed };
}

/** The state once `key` is answered, either way. It is not asked again. */
export function answerUpdate(f: UpdateFacts, stored: unknown, key: string, today: string): AskedState {
  const { state } = checkUpdates(f, stored, today);
  const seen = new Set(state.seen);
  const dates = { ...state.dates };
  const now = currentDates(f);
  if (key === "made" || key === "completed") {
    // Either one tells where the project stands: what came before it is not news any more.
    seen.add("made");
    if (key === "completed") seen.add("completed");
    for (const s of liveSteps(f)) if (bigStep(s) && s.status === "completed") seen.add(`done:${s.id}`);
    Object.assign(dates, now);
  } else if (key.startsWith("moved:")) {
    const [, ref, to] = key.split(":");
    if (ref && to && now[ref] === to) {
      // The project's own start or finish that moved with it is told too.
      for (const [r, d] of Object.entries(now)) if (r === ref || ((r === "start" || r === "due") && d === to)) dates[r] = d;
    }
  } else if (liveSteps(f).some((s) => `done:${s.id}` === key)) {
    seen.add(key);
  }
  return { seen: [...seen], dates };
}
