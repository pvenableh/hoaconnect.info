/**
 * useBoardApprovals — a closed decision taken to the board, and the project it
 * starts (docs/spec-decision-track.md, slice 1).
 *
 * Everything goes through /api/org/board-approvals: who may see, decide or
 * start a project is resolved there from the caller's role context (a board
 * seat, an admin, a projects grant), which the page cannot read. `can` is what
 * the route said; a button shown from it never grants anything, the route
 * checks again.
 */
import type { MotionScreen } from "#core/shared/track/motion-screen";

export type { MotionScreen };

/** One option of the decision, as the board may name it. */
export interface ApprovalOptionChoice {
  key: string;
  label: string;
  cost: number | null;
  /** The motion the option would be put with when the voters chose it. */
  motion: string;
}

/** What the panel says about the decision behind an approval. */
export interface ApprovalDecisionState {
  closed: boolean;
  /** `chosen`, `tied`, `not_passed`, `no_quorum`, `no_votes`; null while open. */
  outcome: string | null;
  sentence: string | null;
  chosenKey: string | null;
  options: ApprovalOptionChoice[];
}

export type BoardApprovalStatus = "pending" | "passed" | "failed" | "tabled";

interface Linked {
  id: string;
  title: string;
}

export type BoardApprovalMethod = "sign_off" | "board_vote" | "meeting_vote";
export type BoardVoteChoice = "yes" | "no" | "abstain";

/** The meeting an approval is on. */
export interface ApprovalMeeting {
  id: string;
  title: string;
  date: string | null;
  type: string | null;
  status: string | null;
  /** `met`, `not_met`, or null when nobody has recorded it. */
  quorum: string | null;
}

export interface ApprovalPerson {
  id: string;
  name: string;
}

/** A current board seat, and whether it has voted on this motion. */
export interface ApprovalSeat {
  memberId: string;
  name: string;
  office: string | null;
  voted: boolean;
}

/** A director's vote, by name: board votes are on the record (spec, "Votes are named"). */
export interface ApprovalNamedVote {
  memberId: string;
  name: string;
  office: string | null;
  vote: BoardVoteChoice;
}

/** Where the vote stands under the rule, as if it closed now. */
export interface ApprovalStanding {
  result: "passed" | "failed";
  tally: string;
  sentence: string;
  notVoting: string[];
}

export interface ApprovalMinutesLink {
  meetingId: string;
  posted: boolean;
  status: string | null;
}

export interface BoardApproval {
  id: string;
  motion: string;
  method: BoardApprovalMethod | string;
  status: BoardApprovalStatus;
  optionLabel: string | null;
  optionCost: number | null;
  yes: number;
  no: number;
  abstain: number;
  note: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  decision: Linked | null;
  idea: Linked | null;
  meeting: ApprovalMeeting | null;
  movedBy?: ApprovalPerson | null;
  secondedBy?: ApprovalPerson | null;
  project: Linked | null;
}

export interface ApprovalCan {
  decide: boolean;
  startProject: boolean;
  projectWrite: boolean;
  /** This caller holds a seat and the vote is open. */
  vote?: boolean;
  /** The vote is open (a board vote, or a meeting vote on a meeting not yet over). */
  voting?: boolean;
  /** May enter a hand vote and close a meeting vote. */
  runMeeting?: boolean;
}

/** What every vote route answers: the approval, the seats and named votes, and what the caller may do. */
export interface ApprovalVoteState {
  approval: BoardApproval;
  seats: ApprovalSeat[];
  votes: ApprovalNamedVote[];
  myVote: BoardVoteChoice | null;
  standing: ApprovalStanding | null;
  minutes: ApprovalMinutesLink | null;
  can: Pick<ApprovalCan, "decide" | "vote" | "voting" | "runMeeting">;
}

export interface DecisionApprovalRead {
  approval: BoardApproval | null;
  decision: ApprovalDecisionState | null;
  can: ApprovalCan;
  seats?: ApprovalSeat[];
  votes?: ApprovalNamedVote[];
  myVote?: BoardVoteChoice | null;
  standing?: ApprovalStanding | null;
  minutes?: ApprovalMinutesLink | null;
}

export interface MeetingChoice {
  id: string;
  title: string;
  date: string | null;
  type: string;
  status: string;
  quorum: string | null;
}

export interface MeetingMotion {
  approval: BoardApproval;
  roll: { sentence: string; yes: string[]; no: string[]; abstain: string[]; notVoting: string[] } | null;
  decision: Linked | null;
  project: Linked | null;
}

export interface CloseVoteInput {
  tabled?: boolean;
  note?: string | null;
  movedBy?: string | null;
  secondedBy?: string | null;
  votes?: Array<{ memberId: string; vote: BoardVoteChoice | null }>;
}

/** The one line other pages show for an approval: "Approved by the board at the Board meeting on January 14, 2027, 4 to 1." */
export function approvalLine(a: Pick<BoardApproval, "status" | "method" | "yes" | "no" | "decidedAt" | "decidedByName" | "meeting">): string {
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "");
  if (a.status === "pending") return a.meeting ? `Waiting for the board, on the ${a.meeting.title} agenda.` : "Waiting for the board.";
  const verb = a.status === "passed" ? "Approved" : a.status === "failed" ? "Not approved" : "Tabled";
  if (a.method === "sign_off") {
    const by = a.decidedByName ? ` by ${a.decidedByName}` : "";
    const on = a.decidedAt ? ` on ${day(a.decidedAt)}` : "";
    return `${verb}${by}${on}.`;
  }
  const count = a.status === "tabled" ? "" : `, ${a.yes} to ${a.no}`;
  if (a.method === "meeting_vote" && a.meeting) {
    const on = a.meeting.date ? ` on ${day(a.meeting.date)}` : "";
    const title = /meeting$/i.test(a.meeting.title.trim()) ? a.meeting.title.trim() : `${a.meeting.title.trim()} meeting`;
    return `${verb} by the board at the ${title}${on}${count}.`;
  }
  const on = a.decidedAt ? ` on ${day(a.decidedAt)}` : "";
  return `${verb} by a board vote${on}${count}.`;
}

export interface ProjectHandoffFile {
  id: string;
  kind: "image" | "attachment";
  name: string;
  type: string | null;
}

export interface ProjectHandoffDraft {
  draft: { title: string; description: string | null; budget_amount: number | null; status: string; member_visible: boolean };
  files: ProjectHandoffFile[];
}

export interface StartProjectInput {
  title?: string;
  description?: string | null;
  budget_amount?: number | null;
  fileIds?: string[];
}

/** The refusal code a route attached (`data.reason`), when it did. */
export const approvalRefusal = (e: any): string | null => e?.data?.data?.reason ?? e?.data?.reason ?? null;

export const useBoardApprovals = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /** The URL's community wins over the stored selection, as in usePolls. */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  const path = (id: string, rest = "") => `/api/org/board-approvals/${encodeURIComponent(id)}${rest}`;

  /** The approval of a decision (null before it is sent), what the panel states, and what the caller may do. */
  const forDecision = (pollId: string) =>
    $fetch<DecisionApprovalRead>("/api/org/board-approvals", { query: { ...orgParam(), decision: pollId } });

  /** Send a closed decision to the board. With no chosen option, `optionId` and `motion` are needed. */
  const send = (decisionId: string, input: { optionId?: string; motion?: string } = {}) =>
    $fetch<{ approval: BoardApproval; created: boolean }>("/api/org/board-approvals", {
      method: "POST",
      body: { ...orgParam(), decisionId, ...input },
    });

  /** The board's sign-off. A note is needed for `failed` and `tabled`. */
  const decide = (id: string, status: "passed" | "failed" | "tabled", note?: string | null) =>
    $fetch<{ approval: BoardApproval; recorded: boolean; ideaMoved: "approved" | "declined" | null; ideaError: string | null }>(path(id, "/decide"), {
      method: "POST",
      body: { ...orgParam(), status, note: note ?? null },
    });

  /** What the project would take, before anything is created. */
  const projectDraft = (id: string) => $fetch<ProjectHandoffDraft>(path(id, "/project"), { query: orgParam() });

  /** Start the project of a passed approval. */
  const startProject = (id: string, input: StartProjectInput) =>
    $fetch<{ projectId: string; files: { copied: number; failed: string[] } }>(path(id, "/project"), {
      method: "POST",
      body: { ...orgParam(), ...input },
    });

  /** The approval of an idea, for the idea page's reference line. */
  const forIdea = (ideaId: string) => $fetch<DecisionApprovalRead>("/api/org/board-approvals", { query: { ...orgParam(), idea: ideaId } });

  // ── Slice 2: the board vote and the meeting ──────────────────────────────

  /** Upcoming board and special meetings: `next` is the soonest board meeting. */
  const meetings = () => $fetch<{ next: MeetingChoice | null; others: MeetingChoice[] }>("/api/org/board-approvals/meetings", { query: orgParam() });

  const post = <T>(id: string, rest: string, body: object) => $fetch<T>(path(id, rest), { method: "POST", body: { ...orgParam(), ...body } });

  /** How the board approves: a sign-off, a vote in the app, or a vote at a meeting (needs a meeting first). */
  const setMethod = (id: string, method: BoardApprovalMethod) => post<ApprovalVoteState>(id, "/method", { method });

  /** Put the motion on a meeting's agenda, move it, or take it off (`null`). */
  const setMeeting = (id: string, meeting: string | null) =>
    post<ApprovalVoteState & { methodReset: boolean; paper: string; warning?: string | null }>(id, "/meeting", { meeting });

  /** A director's own vote, changeable until the vote closes. */
  const vote = (id: string, choice: BoardVoteChoice) => post<ApprovalVoteState>(id, "/vote", { vote: choice });

  /** A vote taken by hand in the room, typed in by whoever runs the meeting. */
  const handVote = (id: string, input: Pick<CloseVoteInput, "movedBy" | "secondedBy" | "votes">) => post<ApprovalVoteState>(id, "/hand-vote", input);

  /** Close the vote (the rule decides), or table it with a note. */
  const close = (id: string, input: CloseVoteInput = {}) =>
    post<
      ApprovalVoteState & {
        recorded: boolean;
        ideaMoved: "approved" | "declined" | null;
        ideaError: string | null;
        minutes: ApprovalMinutesLink | "written" | "none" | null;
        minutesError: string | null;
        outcome: { sentence: string; tally: string; notVoting: string[] };
      }
    >(id, "/close", input);

  /** Bring a passed sign-off or board vote to a later meeting, for its minutes. */
  const ratify = (id: string, meeting: string) => post<ApprovalVoteState>(id, "/ratify", { meeting });

  /** The board motions on a meeting, with their roll calls. */
  const motionsFor = (meetingId: string) =>
    $fetch<{ motions: MeetingMotion[]; minutes: ApprovalMinutesLink | null }>(`/api/org/meetings/${encodeURIComponent(meetingId)}/motions`, { query: orgParam() });

  /** A motion as the meeting room shows it: counts only while open, the roll call once decided. Ask for the image once. */
  const screen = (id: string, withImage = true) =>
    $fetch<MotionScreen>(path(id, "/screen"), { query: { ...orgParam(), ...(withImage ? {} : { image: "0" }) } });

  return { forDecision, forIdea, send, decide, projectDraft, startProject, meetings, setMethod, setMeeting, vote, handVote, close, ratify, motionsFor, screen };
};
