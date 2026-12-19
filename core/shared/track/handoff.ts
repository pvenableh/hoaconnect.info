/**
 * The hand-off from a decision to the board and on to a project
 * (docs/spec-decision-track.md, slice 1): the motion the board is asked, and
 * what the project takes from the chosen option.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { MAX_MOTION_LENGTH } from "./records";

/** A project's title column. */
export const MAX_PROJECT_TITLE_LENGTH = 255;

const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");

/** A stored decimal (a string from Directus) as a number; null when absent. */
export function costOf(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** "$18,400", or "$18,400.50". */
export function formatCost(cost: number): string {
  const digits = Number.isInteger(cost) ? 0 : 2;
  return `$${cost.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export interface MotionInput {
  readonly kind?: string | null;
  /** A poll's `target_audience` (all, owners, tenants, board_members); a ballot's is always owners. */
  readonly audience?: string | null;
  /** The option's place on the ballot, 1-based. */
  readonly position: number;
  readonly label: string;
  readonly cost?: unknown;
}

/** Who chose, by who the decision was put to: a ballot is always the owners'. */
const CHOOSERS: Readonly<Record<string, string>> = {
  owners: "the owners",
  tenants: "the tenants",
  board_members: "the board",
  all: "the members",
};

/** The clause a pre-filled motion ends with; a motion for a hand-picked option drops it. */
export const CHOSEN_BY = /, as chosen by the (owners|tenants|board|members)$/;

/** "Approve Option 2, Hotel Chic Dark, at $18,400, as chosen by the owners". */
export function approvalMotion(o: MotionInput): string {
  const cost = costOf(o.cost);
  const at = cost === null ? "" : `, at ${formatCost(cost)}`;
  const who = o.kind === "ballot" ? CHOOSERS.owners : (CHOOSERS[String(o.audience ?? "all")] ?? CHOOSERS.all);
  const tail = `, as chosen by ${who}`;
  // Clipped before the clause, so a long label never cuts who chose it.
  return `${clip(`Approve Option ${o.position}, ${o.label.trim()}${at}`, MAX_MOTION_LENGTH - tail.length)}${tail}`;
}

export interface ProjectDraft {
  readonly title: string;
  readonly description: string | null;
  readonly budget_amount: number | null;
  readonly status: "planning";
  readonly member_visible: true;
}

export function decisionProjectDraft(input: {
  readonly title?: unknown;
  readonly description?: unknown;
  readonly optionCount: number;
  readonly option: { readonly label?: unknown; readonly summary?: unknown; readonly cost?: unknown; readonly cost_note?: unknown } | null;
}): ProjectDraft {
  const title = text(input.title);
  const label = text(input.option?.label);
  const cost = costOf(input.option?.cost);
  const costNote = text(input.option?.cost_note);
  const costLine = costNote ? `Cost: ${cost === null ? "" : `${formatCost(cost)} `}${costNote}` : "";
  const description = [text(input.option?.summary), text(input.description), costLine]
    .filter((p, i, all) => p && all.indexOf(p) === i)
    .join("\n\n");
  return {
    title: clip(label && input.optionCount > 2 ? `${title}: ${label}` : title, MAX_PROJECT_TITLE_LENGTH),
    description: description || null,
    budget_amount: cost,
    status: "planning",
    member_visible: true,
  };
}
