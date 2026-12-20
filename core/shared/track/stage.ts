/**
 * The track: Idea → Discussion → Vote → Board → Project
 * (docs/spec-decision-track.md, "The shape" and "Slice 3"). Not a record: it is
 * worked out from the idea, decision, board approval and project that exist,
 * and every page that shows a track draws from here.
 *
 * The input is what ONE viewer may know (core/shared/track/facts.ts builds it).
 * A record they may not see is `{ withheld: true }`: it still places the track,
 * and nothing about it is said.
 *
 * The current stage is the one the track is waiting on. A closed vote with a
 * chosen option is at Board; an approval that passed is at Project.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { formatCalendarDay } from "../calendar-day";
import { approvalLine } from "./approval";

export const TRACK_STAGES = ["idea", "discussion", "vote", "board", "project"] as const;
export type TrackStageKey = (typeof TRACK_STAGES)[number];

export const TRACK_STAGE_LABELS: Readonly<Record<TrackStageKey, string>> = {
  idea: "Idea",
  discussion: "Discussion",
  vote: "Vote",
  board: "Board",
  project: "Project",
};

export interface Withheld {
  readonly withheld: true;
  /** A decision's or idea's status, which places the track. */
  readonly status?: string | null;
  /** A hidden project that is finished, so the track is too. */
  readonly finished?: boolean;
}

export interface TrackIdea {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly dateCreated: string | null;
}

export interface TrackDecision {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  /** A draft shared as "Coming to a vote". */
  readonly shared?: boolean;
  readonly closesAt: string | null;
  /** Poll or ballot, and who it is asked of (`target_audience`): the pipeline's open sheet. */
  readonly kind?: "poll" | "ballot";
  readonly audience?: string | null;
  /** "19 of 28 units have voted" (decisionView's turnout sentence). */
  readonly turnout: string | null;
  /** Once closed: decideOutcome's answer. */
  readonly outcome: { readonly outcome: string; readonly sentence: string } | null;
}

export interface TrackApproval {
  /** Told only to whoever runs ideas and decisions: the pipeline's hand-off sheet opens it. */
  readonly id?: string;
  readonly status: string;
  readonly method: string;
  readonly yes: number;
  readonly no: number;
  readonly decidedAt: string | null;
  readonly decidedByName: string | null;
  /** `id` only for whoever runs: the minutes link on the track's Board stop. */
  readonly meeting: { readonly id?: string; readonly title: string; readonly date: string | null } | null;
}

export interface TrackProject {
  readonly id: string;
  readonly title: string;
  readonly status: string | null;
}

export interface TrackFacts {
  readonly idea?: TrackIdea | Withheld | null;
  readonly decision?: TrackDecision | Withheld | null;
  readonly approval?: TrackApproval | Withheld | null;
  readonly project?: TrackProject | Withheld | null;
}

export type TrackStageState = "done" | "current" | "skipped" | "ahead";

/** The record a stage is read from, for a link. */
export interface TrackRecord {
  readonly kind: "idea" | "decision" | "project";
  readonly id: string;
  readonly title: string;
  /** A decision that has not opened and is not shared: whoever runs it edits it. */
  readonly draft?: boolean;
}

export interface TrackStage {
  readonly key: TrackStageKey;
  readonly label: string;
  readonly state: TrackStageState;
  readonly sentence: string;
  readonly record: TrackRecord | null;
}

export interface Track {
  readonly stages: readonly TrackStage[];
  readonly current: TrackStageKey;
  /** Nothing further happens: done, finished, or stopped. */
  readonly finished: boolean;
  /** The furthest record the viewer may open; null when they may open none. */
  readonly furthest: TrackRecord | null;
}

const isWithheld = (v: unknown): v is Withheld => !!v && (v as Withheld).withheld === true;
const seen = <T extends object>(v: T | Withheld | null | undefined): T | null => (v && !isWithheld(v) ? (v as T) : null);

const NOT_SHOWN = "Nothing here for you to see.";

const day = (iso: string | null | undefined) => formatCalendarDay(iso, { month: "long", day: "numeric", year: "numeric" }, "");
const stop = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

const PROJECT_WORDS: Readonly<Record<string, string>> = {
  planning: "is being planned",
  active: "is under way",
  on_hold: "is on hold",
  completed: "is finished",
  archived: "is closed",
};

/** Where the track waits, and whether anything further can happen. */
function place(f: TrackFacts): { current: TrackStageKey; finished: boolean } {
  const { project, approval, decision, idea } = f;
  const ideaStatus = idea?.status ?? null;

  if (project) {
    const status = seen<TrackProject>(project)?.status;
    const finished = isWithheld(project) ? project.finished === true : status === "completed" || status === "archived";
    return { current: "project", finished };
  }
  const a = seen<TrackApproval>(approval);
  if (a?.status === "passed") return { current: "project", finished: ideaStatus === "done" };
  if (a?.status === "failed") return { current: "board", finished: true };
  if (ideaStatus === "declined" || ideaStatus === "done") return { current: "board", finished: true };
  if (approval) return { current: "board", finished: false };

  // An idea approved with no board record (a helper's Approve) still waits for its project.
  if (ideaStatus === "approved") return { current: "project", finished: false };

  if (decision) {
    if (decision.status === "draft") return { current: "discussion", finished: false };
    if (decision.status === "open") return { current: "vote", finished: false };
    const outcome = seen<TrackDecision>(decision)?.outcome?.outcome;
    // Tied, short of quorum and the like: nothing was chosen, so nothing goes on.
    return outcome && outcome !== "chosen" ? { current: "vote", finished: true } : { current: "board", finished: false };
  }
  return { current: ideaStatus === "voting" ? "vote" : "idea", finished: false };
}

function ideaRecord(f: TrackFacts): TrackRecord | null {
  const i = seen<TrackIdea>(f.idea);
  return i ? { kind: "idea", id: i.id, title: i.title } : null;
}

function decisionRecord(f: TrackFacts): TrackRecord | null {
  const d = seen<TrackDecision>(f.decision);
  return d ? { kind: "decision", id: d.id, title: d.title, ...(d.status === "draft" && !d.shared ? { draft: true } : {}) } : null;
}

function projectRecord(f: TrackFacts): TrackRecord | null {
  const p = seen<TrackProject>(f.project);
  return p ? { kind: "project", id: p.id, title: p.title } : null;
}

function ideaSentence(f: TrackFacts, at: number, current: number): string {
  if (isWithheld(f.idea)) return NOT_SHOWN;
  const i = seen<TrackIdea>(f.idea);
  if (!i) return "The board started this at a decision.";
  const shared = i.dateCreated ? `Shared on ${day(i.dateCreated)}.` : "Shared.";
  if (at !== current) return shared;
  if (i.status === "under_review") return `${shared} The board is reviewing it.`;
  return `${shared} The board has not taken it up yet.`;
}

function discussionSentence(f: TrackFacts, state: TrackStageState): string {
  if (state === "ahead") return "The question has not been written yet.";
  if (state === "skipped") return "No vote was held.";
  const d = f.decision;
  if (isWithheld(d)) return NOT_SHOWN;
  if (d?.status === "draft") {
    return d.shared ? "Coming to a vote. Questions are open; voting has not opened." : "The question is being written. Voting has not opened.";
  }
  return "The question was written and put to a vote.";
}

function voteSentence(f: TrackFacts, state: TrackStageState): string {
  if (state === "ahead") return "No vote yet.";
  if (state === "skipped") return "Decided without a vote.";
  if (isWithheld(f.decision)) return NOT_SHOWN;
  const d = seen<TrackDecision>(f.decision);
  if (!d) return "The idea was put to a vote.";
  if (d.status === "open") {
    const parts = ["Voting is open."];
    if (d.turnout) parts.push(stop(d.turnout));
    if (d.closesAt) parts.push(`It closes on ${day(d.closesAt)}.`);
    return parts.join(" ");
  }
  return d.outcome ? stop(d.outcome.sentence) : "Voting has closed.";
}

function boardSentence(f: TrackFacts, state: TrackStageState, finished: boolean): string {
  if (isWithheld(f.approval)) return NOT_SHOWN;
  const a = seen<TrackApproval>(f.approval);
  if (a) return approvalLine(a);
  const status = f.idea?.status;
  if (status === "declined") return "The board decided not to go ahead.";
  if (status === "done") return "The board marked this done.";
  if (status === "approved") return "Approved by the board.";
  if (state === "skipped") return "No board approval was recorded.";
  if (state === "current" && !finished) return "Waiting for the board to take it up.";
  return "Not with the board yet.";
}

function projectSentence(f: TrackFacts, state: TrackStageState): string {
  if (isWithheld(f.project)) return NOT_SHOWN;
  const p = seen<TrackProject>(f.project);
  if (p) return `The project ${PROJECT_WORDS[p.status ?? "planning"] ?? PROJECT_WORDS.planning}.`;
  return state === "current" ? "The project has not been started." : "No project yet.";
}

/** Has this stage a record behind it? */
function reached(f: TrackFacts, key: TrackStageKey): boolean {
  const status = f.idea?.status;
  if (key === "idea") return !!f.idea;
  if (key === "discussion") return !!f.decision;
  if (key === "vote") return !!f.decision && f.decision.status !== "draft";
  if (key === "board") return !!f.approval || status === "approved" || status === "declined" || status === "done";
  return !!f.project;
}

export function trackOf(facts: TrackFacts): Track {
  const { current, finished } = place(facts);
  const now = TRACK_STAGES.indexOf(current);

  const stages = TRACK_STAGES.map((key, i): TrackStage => {
    const state: TrackStageState = i === now ? "current" : i > now ? "ahead" : reached(facts, key) ? "done" : "skipped";
    // After a track that stopped, the later stages never happen.
    const over = finished && state === "ahead";
    const sentence = over
      ? "This did not go further."
      : key === "idea"
        ? ideaSentence(facts, i, now)
        : key === "discussion"
          ? discussionSentence(facts, state)
          : key === "vote"
            ? voteSentence(facts, state)
            : key === "board"
              ? boardSentence(facts, state, finished)
              : projectSentence(facts, state);
    const record =
      state === "ahead" || state === "skipped"
        ? null
        : key === "idea"
          ? ideaRecord(facts)
          : key === "project"
            ? projectRecord(facts)
            : // The board's answer is shown on the decision, or on the idea that went straight to it.
              (decisionRecord(facts) ?? (key === "board" ? ideaRecord(facts) : null));
    return { key, label: TRACK_STAGE_LABELS[key], state, sentence, record };
  });

  return { stages, current, finished, furthest: projectRecord(facts) ?? decisionRecord(facts) ?? ideaRecord(facts) };
}

/** Is there a track to draw? A project the board started by hand has none. */
export function hasTrack(facts: TrackFacts | null | undefined): facts is TrackFacts {
  return !!facts && !!(facts.idea || facts.decision || facts.approval);
}
