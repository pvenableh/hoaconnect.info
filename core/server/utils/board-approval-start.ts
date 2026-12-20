/**
 * Starting the project of a passed board approval (docs/spec-decision-track.md,
 * slice 1), shared by the decision page's route and the idea page's Start a
 * project, so the project takes the chosen option the same way from either.
 */
import { deleteItem, updateItem } from "@directus/sdk";
import { copyOptionFiles, handoffOf, handoffSpecs, oneApprovalAtATime, rereadApproval, updateApprovalIf, type HandoffFile } from "./board-approvals";
import { approvalDraft } from "./board-approval-project";
import { createProject } from "./project-create";
import { MAX_PROJECT_TITLE_LENGTH, type ProjectDraft } from "#core/shared/track/handoff";

export const alreadyLinked = (projectId: string | null) =>
  createError({ statusCode: 409, statusMessage: "This approval already has a project.", data: { reason: "already_linked", projectId } });

/** What the project would take: the option's draft and files, and the idea it came from. */
export interface ApprovalHandoff {
  readonly pollId: string | null;
  readonly ideaId: string | null;
  readonly ideaRow: any | null;
  readonly draft: ProjectDraft;
  readonly files: HandoffFile[];
}

/** Reads the decision behind an approval (and its idea) and drafts the project. */
export async function readApprovalHandoff(orgId: string, approval: any): Promise<ApprovalHandoff> {
  const pollId: string | null = approval.decision?.id ?? null;
  const ideaId: string | null = approval.idea?.id ?? null;
  const read = await readItemsBatch({
    ...(pollId ? handoffSpecs(orgId, pollId) : {}),
    ...(ideaId ? { idea_link: { collection: "hoa_ideas", filter: { id: { _eq: ideaId }, organization: { _eq: orgId } }, fields: ["id", "status", "project.id"], limit: 1 } } : {}),
  });
  const ideaRow = read.idea_link?.[0] ?? null;
  // The idea page can reverse an approval; a declined idea starts nothing.
  if (ideaRow?.status === "declined") {
    throw createError({ statusCode: 409, statusMessage: "The idea this came from is marked not going ahead.", data: { reason: "not_approved" } });
  }
  const { draft, files } = approvalDraft(approval, pollId ? handoffOf(read) : null);
  return { pollId, ideaId, ideaRow, draft, files };
}

/** The edits the sheet sent, each defaulting to the draft; a bad one is a 400. */
export function applyDraftEdits(draft: ProjectDraft, raw: Record<string, any>) {
  const title = (typeof raw.title === "string" ? raw.title.trim() : draft.title) || "";
  if (!title || title.length > MAX_PROJECT_TITLE_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: `Give the project a title of at most ${MAX_PROJECT_TITLE_LENGTH} characters.` });
  }
  const description = raw.description === undefined ? draft.description : String(raw.description ?? "").replace(/\r\n/g, "\n").trim() || null;
  const budget = raw.budget_amount === undefined ? draft.budget_amount : raw.budget_amount === null || raw.budget_amount === "" ? null : Number(raw.budget_amount);
  if (budget !== null && !(Number.isFinite(budget) && budget >= 0)) {
    throw createError({ statusCode: 400, statusMessage: "A budget is an amount of zero or more." });
  }
  const wanted = Array.isArray(raw.fileIds) ? new Set<string>(raw.fileIds.map(String)) : null;
  return { draft: { ...draft, title, description, budget_amount: budget }, wanted };
}

/**
 * Creates the project, claims the approval for it (only while it has none),
 * links the decision, the approval and the idea, and copies the option's files.
 * One project per approval; a project that could not be linked is taken back.
 */
export async function startApprovalProject(input: {
  readonly orgId: string;
  readonly userId: string;
  readonly approvalId: string;
  readonly handoff: ApprovalHandoff;
  readonly draft: ProjectDraft;
  readonly wanted: ReadonlySet<string> | null;
}) {
  const { orgId, userId, approvalId: id, handoff, draft, wanted } = input;
  return oneApprovalAtATime(id, async () => {
    // Read again inside the lock: a second click, or the idea page, may have
    // started it while this request was reading.
    const fresh = await rereadApproval(orgId, id);
    if (fresh?.project?.id) throw alreadyLinked(String(fresh.project.id));
    if (fresh?.status !== "passed") throw createError({ statusCode: 409, statusMessage: "The board has to approve this first.", data: { reason: "not_approved" } });

    const directus = getTypedDirectus();
    const created: any = await createProject(orgId, draft, userId);
    const projectId = String(created?.id ?? "");
    if (!projectId) throw createError({ statusCode: 502, statusMessage: "Couldn't create the project. Try again." });
    try {
      // The approval is claimed only while it has no project: another server
      // starting it at the same moment loses here, and its project is removed.
      if (!(await updateApprovalIf(orgId, id, { status: { _eq: "passed" }, project: { _null: true } }, { project: projectId }))) {
        throw alreadyLinked(null);
      }
      await directus.request(updateItem("hoa_projects" as any, projectId, { decision: handoff.pollId, board_approval: id } as any, { fields: ["id"] } as any));
    } catch (e) {
      // An unlinked project is one nobody asked for: take it back (the
      // approval's link to it goes with it, SET NULL).
      console.error("[board-approvals/project] link failed; removing the project:", (e as Error)?.message);
      await directus.request(deleteItem("hoa_projects", projectId)).catch(() => {});
      throw e;
    }
    if (handoff.ideaId && handoff.ideaRow && !handoff.ideaRow.project?.id) {
      await directus
        .request(updateItem("hoa_ideas" as any, handoff.ideaId, { project: projectId } as any, { fields: ["id"] } as any))
        .catch((e: any) => console.error("[board-approvals/project] idea not linked:", e?.message ?? e));
    }
    const copied = await copyOptionFiles(orgId, userId, projectId, handoff.files.filter((f) => !wanted || wanted.has(f.id)));
    return { projectId, files: copied };
  });
}
