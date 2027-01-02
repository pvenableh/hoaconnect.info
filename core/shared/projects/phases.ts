/**
 * A project made of phases (docs/plan-nested-projects.md). Pure.
 *
 * A phase is a project whose `parent_project` is set: two levels, never three.
 * Each payment, budget and step belongs to one of them, so the whole is the
 * project's own plus every phase's, each part added once.
 */
import { inCents, projectCost, type ProjectCost, type ProjectPayment } from "./payments";
import { projectSteps, type Step, type StepEventLike } from "./steps";

/** The money on the project itself and on none of its phases: a part, never the total. */
export const SHARED_COSTS = "Shared costs";

interface Money {
  payments?: readonly ProjectPayment[] | null;
  expense_total?: number | string | null;
  actual_spend?: number | string | null;
  budget_amount?: number | string | null;
}
interface Dates {
  start_date?: string | null;
  due_date?: string | null;
  completion_date?: string | null;
}
export interface PhaseLike extends Money, Dates {
  id: string;
  title?: string | null;
  status?: string | null;
  member_visible?: boolean | null;
  events?: readonly StepEventLike[] | null;
  files?: readonly unknown[] | null;
  vendors?: readonly unknown[] | null;
}
export interface ProjectWithPhases extends PhaseLike {
  /** Null when they could not be read: what is shown is then the project's own part only. */
  phases?: readonly PhaseLike[] | null;
}

const titleOf = (p: { title?: string | null }) => p.title || "Untitled phase";
const idOf = (v: unknown): string | null => (typeof v === "string" ? v || null : v && typeof v === "object" && (v as { id?: unknown }).id ? String((v as { id: unknown }).id) : null);

/** Phases still counted: an archived one was dropped. */
export const livePhases = <P extends { status?: string | null }>(phases: readonly P[] | null | undefined): P[] => (phases ?? []).filter((p) => p.status !== "archived");
export const openPhases = <P extends { status?: string | null }>(phases: readonly P[] | null | undefined): P[] => livePhases(phases).filter((p) => p.status !== "completed");

/** "9 phases, 4 done"; null with none. */
export function phaseWords(phases: readonly { status?: string | null }[] | null | undefined): string | null {
  const live = livePhases(phases);
  if (!live.length) return null;
  const done = live.length - openPhases(live).length;
  return `${live.length} ${live.length === 1 ? "phase" : "phases"}${done ? `, ${done} done` : ""}`;
}

/** What is asked before a project with work left is finished; null when nothing is open. */
export function finishQuestion(phases: readonly { status?: string | null }[] | null | undefined): { title: string; body: string } | null {
  const n = openPhases(phases).length;
  if (!n) return null;
  return { title: `Finish with ${n} ${n === 1 ? "phase" : "phases"} still open?`, body: `${n === 1 ? "It stays" : "They stay"} as ${n === 1 ? "it is" : "they are"}, and can still be worked on.` };
}

export interface WholeCost extends ProjectCost {
  /** Phases with no budget of their own: the total budget leaves them out. */
  unbudgeted: number;
}

/** What the whole project cost: its own part and every phase's. Without phases, the project's own cost. */
export function wholeCost(p: ProjectWithPhases): WholeCost {
  const own = projectCost(p);
  const phases = p.phases ?? [];
  if (!phases.length) return { ...own, unbudgeted: 0 };
  const parts = phases.map((x) => ({ label: titleOf(x), cost: projectCost(x), dropped: x.status === "archived" }));
  const all = [...parts, { label: SHARED_COSTS, cost: own, dropped: false }];
  const paid = all.reduce((n, x) => n + inCents(x.cost.paid), 0);
  // A dropped phase's money was spent; its budget is no longer planned.
  const budget = all.reduce((n, x) => n + (x.dropped ? 0 : inCents(x.cost.budget)), 0);
  return {
    paid: paid / 100,
    budget: budget ? budget / 100 : null,
    over: budget ? (paid - budget) / 100 : null,
    groups: all
      .filter((x) => x.cost.paid)
      .sort((a, b) => b.cost.paid - a.cost.paid || a.label.localeCompare(b.label))
      .map((x) => ({ label: x.label, amount: x.cost.paid, pct: (inCents(x.cost.paid) / paid) * 100 })),
    unbudgeted: parts.filter((x) => !x.dropped && x.cost.budget == null).length,
  };
}

export interface WholePayment extends ProjectPayment {
  /** The project or phase it is on, which is where it is taken off. */
  projectId: string;
  /** Its phase's name; null on the project itself. */
  phase: string | null;
}

/** Every payment, oldest first; null when the project's own were not read. */
export function wholePayments(p: ProjectWithPhases): WholePayment[] | null {
  if (!p.payments) return null;
  return [
    ...p.payments.map((x) => ({ ...x, projectId: p.id, phase: null })),
    ...(p.phases ?? []).flatMap((f) => (f.payments ?? []).map((x) => ({ ...x, projectId: f.id, phase: titleOf(f) }))),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

export const wholeEvents = (p: ProjectWithPhases): StepEventLike[] => [...(p.events ?? []), ...(p.phases ?? []).flatMap((f) => f.events ?? [])];

/** How many vendors worked on it, each counted once, and how many files it and its phases hold. */
export function wholeCounts(p: ProjectWithPhases): { vendors: number; files: number } {
  const parts = [p, ...(p.phases ?? [])];
  const vendors = new Set(parts.flatMap((x) => x.vendors ?? []).map((v) => idOf((v as { hoa_vendors_id?: unknown })?.hoa_vendors_id)).filter(Boolean));
  return { vendors: vendors.size, files: parts.reduce((n, x) => n + (x.files?.length ?? 0), 0) };
}

export interface PhaseVendor<V> {
  /** Its row on the first phase that names it. */
  row: V;
  phases: string[];
}

/** The vendors on its phases that are not on the project itself, each once, with the phases it worked on. */
export function phaseVendors<V extends { hoa_vendors_id?: unknown }>(own: readonly V[] | null | undefined, phases: readonly { title?: string | null; vendors?: readonly V[] | null }[] | null | undefined): PhaseVendor<V>[] {
  const ours = new Set((own ?? []).map((v) => idOf(v.hoa_vendors_id)));
  const found = new Map<string, PhaseVendor<V>>();
  for (const f of phases ?? [])
    for (const row of f.vendors ?? []) {
      const id = idOf(row.hoa_vendors_id);
      if (!id || ours.has(id)) continue;
      const at = found.get(id) ?? { row, phases: [] };
      at.phases.push(titleOf(f));
      found.set(id, at);
    }
  return [...found.values()];
}

/** Its first day and, once finished, its last: its own dates, else its phases' earliest and latest. */
export function wholeSpan(p: ProjectWithPhases): { start: string | null; end: string | null } {
  const phases = livePhases(p.phases);
  const days = (vs: (string | null | undefined)[]) => vs.filter((v): v is string => !!v).map((v) => v.slice(0, 10)).sort();
  return {
    start: p.start_date?.slice(0, 10) ?? days(phases.map((x) => x.start_date))[0] ?? null,
    end: p.completion_date?.slice(0, 10) ?? days(phases.map((x) => x.completion_date)).at(-1) ?? null,
  };
}

export type StoryStep<E extends StepEventLike = StepEventLike> = Step<E> & { phase: { id: string; title: string } | null };

/**
 * Every step in one story, each with its phase. Each project's steps are read
 * by its own status, so a phase on hold is never late; only the first step
 * still ahead is "next".
 */
export function wholeSteps<E extends StepEventLike>(p: ProjectWithPhases, today: string): StoryStep<E>[] {
  const of = (x: PhaseLike, phase: StoryStep["phase"]) => projectSteps((x.events ?? []) as E[], today, x.status).map((s) => ({ ...s, phase }));
  const own = of(p, null);
  if (!p.phases?.length) return own;
  const all = [...own, ...livePhases(p.phases).flatMap((f) => of(f, { id: f.id, title: titleOf(f) }))];
  const dated = all.filter((s) => s.start).sort((a, b) => a.start!.localeCompare(b.start!) || a.end!.localeCompare(b.end!));
  let nextTaken = false;
  return [...dated, ...all.filter((s) => !s.start)].map((s, i) => {
    const again = s.state === "next" && nextTaken;
    if (s.state === "next") nextTaken = true;
    return { ...s, number: i + 1, ...(again ? { state: "upcoming" as const, stateLabel: "" } : {}) };
  });
}

// ── What a resident may know ─────────────────────────────────────────────────

/**
 * A step for the project's own people: when a payment is due, and the last day
 * to tell the vendor the board is leaving (docs/spec-contract-alerts.md). Only
 * the paper wizard sets `kind_hint`; a step without one is shown as before.
 */
export const staffStep = (s: { kind_hint?: string | null } | null | undefined): boolean => s?.kind_hint === "payment" || s?.kind_hint === "notice";

const KIND_LABELS: Record<string, string> = { start: "Start", notice: "Notice", warranty: "Warranty" };
/** What a wizard's date is called where its type would only say "Other"; null for every other step. */
export const wizardKindLabel = (s: { type?: string | null; kind_hint?: string | null } | null | undefined): string | null =>
  (s?.type === "other" && KIND_LABELS[s.kind_hint ?? ""]) || null;

/** What the paper wizard calls the first and the last day of the work, until someone renames them. */
export const START_TITLE = "Work starts";
export const FINISH_TITLE = "Work ends";

const plainStep = (v: any) => {
  if (!v || typeof v !== "object") return v;
  const { kind_hint: _kind, ...rest } = v;
  return rest;
};

/** The steps a reader who is not the project's staff is told of, none naming one that was left out. `all`: a board seat reads every step. */
export function residentSteps<S extends Record<string, any>>(steps: readonly S[] | null | undefined, all = false): S[] {
  return (steps ?? [])
    .filter((s) => all || !staffStep(s))
    .map((s) => ({ ...s, ...("depends_on" in s ? { depends_on: !all && staffStep(s.depends_on) ? null : plainStep(s.depends_on) } : {}) }));
}

/**
 * The links of a project a resident may see, with every hidden one gone: no
 * title, count or id says that a hidden phase, project or step exists.
 */
export function shownLinks<T extends Record<string, any>>(row: T, allSteps = false): T {
  const out: Record<string, any> = { ...row };
  if (Array.isArray(out.events)) out.events = residentSteps(out.events, allSteps);
  const bare = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== "member_visible" && k !== "project" && k !== "kind_hint"));
  if ("children" in out) out.children = (out.children ?? []).filter((c: any) => c?.member_visible === true).map(bare);
  if ("parent_project" in out) out.parent_project = out.parent_project?.member_visible === true ? bare(out.parent_project) : null;
  if ("parent_event" in out) out.parent_event = out.parent_event?.project?.member_visible === true && (allSteps || !staffStep(out.parent_event)) ? { ...bare(out.parent_event), project: { id: out.parent_event.project.id } } : null;
  return out as T;
}

/** The residents' list: a shown phase of a hidden project stands on its own, and nothing is said of what is hidden. */
export function residentRows<T extends Record<string, any>>(rows: readonly T[], parent?: unknown, allSteps = false): T[] {
  const shown = rows.map((r) => shownLinks(r, allSteps));
  if (parent === "none") return shown.filter((r) => !r.parent_project);
  return parent ? shown.filter((r) => r.parent_project?.id === String(parent)) : shown;
}
