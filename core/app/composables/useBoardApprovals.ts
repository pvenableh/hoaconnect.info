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

export interface BoardApproval {
  id: string;
  motion: string;
  method: string;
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
  meeting: Linked | null;
  project: Linked | null;
}

export interface ApprovalCan {
  decide: boolean;
  startProject: boolean;
  projectWrite: boolean;
}

export interface DecisionApprovalRead {
  approval: BoardApproval | null;
  decision: ApprovalDecisionState | null;
  can: ApprovalCan;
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

  return { forDecision, send, decide, projectDraft, startProject };
};
