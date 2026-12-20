/**
 * The board's pipeline (docs/spec-decision-track.md, "Slice 3"): a column per
 * stage, a card per track that is not finished, and what dragging a card to a
 * column does. The drag and its button both ask `planPipelineMove`; the page
 * then calls the existing route the plan names, and nothing else:
 *
 *   Idea → Discussion    make_decision   POST /api/org/ideas/:id/decision (poll or ballot)
 *   Discussion → Vote    open            POST /api/org/polls/:id/open (preflight, then confirm)
 *   Vote → Board         refused         only a closed decision is there; says when it closes
 *   Board → Project      handoff         the hand-off sheet of the passed approval
 *
 * Anything else returns the card with one sentence saying why.
 *
 * A track the board approved but whose project is not started waits in the
 * Board column (trackOf places it at Project): starting the project is the
 * Board → Project step.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { formatCalendarDay } from "../calendar-day";
import {
  TRACK_STAGES,
  TRACK_STAGE_LABELS,
  trackOf,
  type TrackApproval,
  type TrackDecision,
  type TrackFacts,
  type TrackIdea,
  type TrackRecord,
  type TrackStageKey,
  type Withheld,
} from "./stage";

export interface PipelineCard {
  /** Stable across rereads: the track's first record. */
  readonly key: string;
  readonly title: string;
  readonly column: TrackStageKey;
  /** The current stop's sentence. */
  readonly sentence: string;
  /** What the title links to. */
  readonly record: TrackRecord | null;
  readonly ideaId: string | null;
  readonly decision: {
    readonly id: string;
    readonly status: string;
    readonly closesAt: string | null;
    readonly kind: "poll" | "ballot";
    readonly audience: string | null;
  } | null;
  readonly approval: { readonly id: string | null; readonly status: string } | null;
  /** An idea approved with no board record: its project starts from the idea's page. */
  readonly approvedWithoutRecord: boolean;
}

export interface PipelineFeatures {
  readonly ideas: boolean;
  readonly polls: boolean;
}

const isWithheld = (v: unknown): v is Withheld => !!v && (v as Withheld).withheld === true;
const seen = <T extends object>(v: T | Withheld | null | undefined): T | null => (v && !isWithheld(v) ? (v as T) : null);

const label = (key: TrackStageKey) => TRACK_STAGE_LABELS[key];
const day = (iso: string | null | undefined) => formatCalendarDay(iso, { month: "long", day: "numeric", year: "numeric" }, "");

/** The column a track's card stands in, or null for a finished track. */
export function columnOf(facts: TrackFacts): TrackStageKey | null {
  const track = trackOf(facts);
  if (track.finished) return null;
  // Approved, project not started: the board's next step is to start it.
  if (track.current === "project" && !facts.project) return "board";
  return track.current;
}

export function pipelineCard(facts: TrackFacts): PipelineCard | null {
  const column = columnOf(facts);
  const track = trackOf(facts);
  if (!column || !track.furthest) return null;
  const idea = seen<TrackIdea>(facts.idea);
  const decision = seen<TrackDecision>(facts.decision);
  const approval = seen<TrackApproval>(facts.approval);
  const stage = track.stages.find((s) => s.key === column)!;
  const first = idea ? `idea:${idea.id}` : decision ? `decision:${decision.id}` : `${track.furthest.kind}:${track.furthest.id}`;
  return {
    key: first,
    title: track.furthest.title,
    column,
    sentence: stage.sentence,
    record: track.furthest,
    ideaId: idea?.id ?? null,
    decision: decision
      ? { id: decision.id, status: decision.status, closesAt: decision.closesAt, kind: decision.kind ?? "poll", audience: decision.audience ?? null }
      : null,
    approval: approval ? { id: approval.id ?? null, status: approval.status } : null,
    approvedWithoutRecord: !facts.approval && idea?.status === "approved",
  };
}

/** The stages a community has switched on: no Idea column with ideas off, no Discussion or Vote with decisions off. */
export function pipelineColumns(features: PipelineFeatures): TrackStageKey[] {
  return TRACK_STAGES.filter((k) => (k === "idea" ? features.ideas : k === "discussion" || k === "vote" ? features.polls : true));
}

/** Tracks a community with a feature off still has something to show for. */
export function tracksForFeatures(all: readonly TrackFacts[], features: PipelineFeatures): TrackFacts[] {
  if (!features.ideas && !features.polls) return [];
  const columns = new Set(pipelineColumns(features));
  return all.filter((f) => {
    const column = columnOf(f);
    return !!column && columns.has(column);
  });
}

/** Every card, by column, for the columns shown. */
export function pipelineOf(all: readonly TrackFacts[], features: PipelineFeatures): Record<TrackStageKey, PipelineCard[]> {
  const out = Object.fromEntries(TRACK_STAGES.map((k) => [k, [] as PipelineCard[]])) as Record<TrackStageKey, PipelineCard[]>;
  for (const f of tracksForFeatures(all, features)) {
    const card = pipelineCard(f);
    if (card) out[card.column].push(card);
  }
  return out;
}

export type PipelineStep =
  | { readonly ok: true; readonly step: "make_decision"; readonly ideaId: string }
  | { readonly ok: true; readonly step: "open"; readonly decisionId: string }
  | { readonly ok: true; readonly step: "handoff"; readonly approvalId: string }
  | { readonly ok: false; readonly reason: string };

/** Why a card at Vote cannot be moved on by hand. */
function voteSentence(card: PipelineCard): string {
  const closes = card.decision?.closesAt ? day(card.decision.closesAt) : "";
  return closes
    ? `Voting closes on ${closes}. It moves to Board by itself once it closes.`
    : "Voting is open until whoever runs it closes it. It moves to Board once it closes.";
}

/** What dragging `card` to `to` does, or the one sentence that says why it can't. Null: dropped where it was. */
export function planPipelineMove(card: PipelineCard, to: TrackStageKey): PipelineStep | null {
  const from = card.column;
  if (to === from) return null;
  const at = TRACK_STAGES.indexOf(from);
  const goal = TRACK_STAGES.indexOf(to);
  if (goal < at) return { ok: false, reason: `A card can't go back to ${label(to)}. Change it on its own page.` };
  if (goal > at + 1) {
    // From Idea, Discussion is the next stage even when it is not shown.
    return { ok: false, reason: `One stage at a time: ${label(TRACK_STAGES[at + 1]!)} comes next.` };
  }

  if (from === "idea") {
    if (!card.ideaId) return { ok: false, reason: "There is no idea to put to a vote." };
    if (card.decision) return { ok: false, reason: "This idea already has a decision." };
    return { ok: true, step: "make_decision", ideaId: card.ideaId };
  }
  if (from === "discussion") {
    if (!card.decision || card.decision.status !== "draft") return { ok: false, reason: "Only a draft decision can be opened." };
    return { ok: true, step: "open", decisionId: card.decision.id };
  }
  if (from === "vote") return { ok: false, reason: voteSentence(card) };
  if (from === "board") {
    if (card.approvedWithoutRecord) return { ok: false, reason: "This idea was approved without a board record. Start its project from the idea's page." };
    if (!card.approval) return { ok: false, reason: "The board has not been asked yet. Send it to the board from the decision's page." };
    if (card.approval.status !== "passed") return { ok: false, reason: "The board has not approved this yet." };
    if (!card.approval.id) return { ok: false, reason: "Only whoever runs decisions starts the project." };
    return { ok: true, step: "handoff", approvalId: card.approval.id };
  }
  return { ok: false, reason: "A project is the last stage." };
}

/** The card's button: the same step as dragging it to the next column, for keyboards and phones. */
export function nextStepOf(card: PipelineCard): { readonly to: TrackStageKey; readonly label: string } | null {
  const at = TRACK_STAGES.indexOf(card.column);
  const to = TRACK_STAGES[at + 1];
  if (!to) return null;
  const plan = planPipelineMove(card, to);
  if (!plan || "reason" in plan) return null;
  const words = { make_decision: "Put to a vote", open: "Open the vote", handoff: "Start the project" } as const;
  return { to, label: words[plan.step] };
}
