// The HITL action engine (Phase 4 — docs/plan-earnest-parity-upgrade.md).
//
// Everything the assistant "does" flows through here as a PROPOSAL: a pending
// ai_actions row a human (or, per the trust dial, the system) approves. There is
// no inline-execute lane — even auto-approved actions are logged as an executed
// row and are undoable. Three responsibilities:
//
//   • proposeAction()  — validate + resolve a tool call → write a `pending` row,
//                         and (only for non-outbound actions the org's tier
//                         allows) auto-run it via decideAiAction.
//   • decideAiAction() — the single approve/reject guard: loads the row, verifies
//                        the org, guards `pending`, runs the executor on approve.
//   • undoAiAction()   — revert an executed action using the undo info the
//                        executor captured (delete a created row, restore a value).
//
// Tenant isolation: callers must org-verify before decide/undo (the routes do).
// Executors use the admin client because the caller is already authorized as a
// comms actor — the same trust boundary channels/email writes already use.
//
// getTypedDirectus is auto-imported from server/utils/directus.ts.

import { createAs } from "./create-as";
import { loadFeatureOrg } from "./features";
import { sanitizeRichText } from "#core/shared/rich-text";
import { newMeetingAudience } from "#core/shared/meetings/default-audience";
import { createItem, readItem, readItems, readUsers, updateItem, deleteItem } from "@directus/sdk";
import {
  actionByKey,
  shouldAutoApprove,
  DEFAULT_AUTONOMY_TIER,
  type ActionDef,
  type AutonomyTier,
} from "#core/shared/ai/actions";
import { isKnownAction } from "./llm/tools";
import { rebuildLessons } from "./ai-lessons";
import { buildAiActionEntry, buildAiActionUndoneEntry } from "#core/shared/ledger/entries";

export interface ProposeContext {
  orgId: string;
  userId: string | null;
  conversationId?: string | null;
  /**
   * The Board Room plan this action is a step of (Phase 6). Written verbatim to
   * `ai_actions.session_id`, which is how a briefing finds its own steps again:
   * `plan_id === session_id`. A plain string because the plan id is minted
   * before any row exists to relate to.
   */
  sessionId?: string | null;
  /** What the user is looking at — used to resolve omitted target ids. */
  entityType?: string | null;
  entityId?: string | null;
  autonomyTier?: AutonomyTier;
}

export interface ProposeResult {
  success: boolean;
  summary: string;
  actionId?: string | null;
  status?: string;
  error?: string;
}

/** Undo info an executor stashes so the action can be reverted. */
type UndoInfo =
  | { kind: "delete"; collection: string; id: string }
  | { kind: "restore"; collection: string; id: string; values: Record<string, any> };

interface ExecResult {
  result: Record<string, any>;
  undo?: UndoInfo;
}

interface ExecContext {
  payload: Record<string, any>;
  orgId: string;
  userId: string | null;
}

const directus = () => getTypedDirectus();

// ── id resolution ──────────────────────────────────────────────────────────────
// Every id an executor writes or touches comes from the action's payload, and the
// payload is not trusted: the model proposes it and the edit route lets the
// caller replace it wholesale. Executors run with the admin token, so the check
// below is the only thing keeping one community's action pointed at its own rows.

const NOT_AVAILABLE = "That record isn't available in this association.";

/**
 * The record kinds `add_comment` may attach a note to. Mirrors the
 * `target_collection` enum the model is given in `llm/tools.ts`; a collection
 * outside it is refused rather than looked up.
 */
const COMMENT_TARGETS = new Set(["hoa_requests", "hoa_projects", "hoa_announcements", "hoa_meetings"]);

/** A usable record id: a non-empty string or a finite number, never an object. */
function isRecordId(id: unknown): id is string | number {
  return (typeof id === "string" && id.trim().length > 0) || (typeof id === "number" && Number.isFinite(id));
}

// Confirm a referenced row is in THIS org before we touch it (guards hallucinated
// ids and cross-tenant references). Returns the row or throws a friendly error.
// A missing id is refused here rather than queried: `{ _eq: undefined }` drops
// out of the request, and the filter would then match the org's first row.
async function requireOrgRow(
  collection: string,
  id: unknown,
  orgId: string,
  fields: string[] = ["id"],
  extraFilter: Record<string, any> = {}
): Promise<any> {
  if (!isRecordId(id)) throw new Error(NOT_AVAILABLE);
  const rows = (await directus().request(
    (readItems as any)(collection, {
      filter: { ...extraFilter, id: { _eq: id }, organization: { _eq: orgId } },
      fields,
      limit: 1,
    })
  )) as any[];
  if (!rows?.[0]) throw new Error(NOT_AVAILABLE);
  return rows[0];
}

/** An optional payload id: absent → null; present → must be this org's row. */
async function optionalOrgRowId(
  collection: string,
  id: unknown,
  orgId: string,
  extraFilter: Record<string, any> = {}
): Promise<string | null> {
  if (id === undefined || id === null || id === "") return null;
  const row = await requireOrgRow(collection, id, orgId, ["id"], extraFilter);
  return String(row.id);
}

/** A member a request or violation may name: an active member of THIS org. */
const ACTIVE_MEMBER = { status: { _eq: "active" } };

// ── executors — the only code that writes; keyed by action_type ────────────────
const EXECUTORS: Record<string, (ctx: ExecContext) => Promise<ExecResult>> = {
  async create_task({ payload, orgId, userId }) {
    const project = await optionalOrgRowId("hoa_projects", payload.project_id, orgId);
    const request = await optionalOrgRowId("hoa_requests", payload.request_id, orgId);
    const category = request ? "request" : project ? "project" : "quick";
    const created = (await createAs("hoa_tasks", {
      organization: orgId,
      title: payload.title,
      description: payload.description ?? null,
      priority: payload.priority ?? null,
      due_date: payload.due_date ?? null,
      status: "new",
      category,
      project,
      request,
    }, userId)) as { id: string };
    return { result: { taskId: created.id }, undo: { kind: "delete", collection: "hoa_tasks", id: created.id } };
  },

  async add_comment({ payload, orgId, userId }) {
    if (!COMMENT_TARGETS.has(payload.target_collection)) throw new Error(NOT_AVAILABLE);
    const target = await requireOrgRow(payload.target_collection, payload.target_id, orgId);
    const created = (await createAs("hoa_comments", {
      organization: orgId,
      target_collection: payload.target_collection,
      target_id: String(target.id),
      body: sanitizeRichText(payload.body),
      is_internal: payload.is_internal !== false,
      status: "published",
    }, userId)) as { id: string };
    // An approved action writes a real, published comment — the same event a
    // person typing in the box produces, so it reaches the same people. The
    // browser path pings /api/org/notify-event; here we are already on the
    // server, so call the resolver directly. Best-effort: a missing bell row
    // must never fail an action that already wrote its row.
    // Awaited — Vercel freezes the function once the action responds.
    await announceEvent({
      collection: "hoa_comments",
      action: "create",
      itemId: created.id,
      actorId: userId,
    }).catch(() => {});
    return { result: { commentId: created.id }, undo: { kind: "delete", collection: "hoa_comments", id: created.id } };
  },

  async create_request({ payload, orgId, userId }) {
    const member = await optionalOrgRowId("hoa_members", payload.member_id, orgId, ACTIVE_MEMBER);
    const created = (await createAs("hoa_requests", {
      organization: orgId,
      title: payload.title,
      type: payload.type,
      description: sanitizeRichText(payload.description) || null,
      priority: payload.priority ?? null,
      member,
      status: "open",
    }, userId)) as { id: string };
    return { result: { requestId: created.id }, undo: { kind: "delete", collection: "hoa_requests", id: created.id } };
  },

  async update_request_status({ payload, orgId }) {
    const prev = await requireOrgRow("hoa_requests", payload.request_id, orgId, ["id", "status"]);
    await directus().request(updateItem("hoa_requests", payload.request_id, { status: payload.status } as any));
    return {
      result: { requestId: payload.request_id, status: payload.status, previousStatus: prev.status },
      undo: { kind: "restore", collection: "hoa_requests", id: payload.request_id, values: { status: prev.status ?? null } },
    };
  },

  async assign_request({ payload, orgId }) {
    const prev = await requireOrgRow("hoa_requests", payload.request_id, orgId, ["id", "assigned_to"]);
    // Resolve the assignee THROUGH this org's active membership, never across
    // the platform's users: an address that belongs to someone outside the
    // community fails exactly like an address nobody has, and their name is
    // never read. An empty email is refused before the query, where a dropped
    // `_eq` would otherwise match the org's first member.
    const email = typeof payload.assignee_email === "string" ? payload.assignee_email.trim() : "";
    const notFound = new Error(`No staff member found with the email ${email || "given"}.`);
    if (!email) throw notFound;
    const members = (await directus().request(
      (readItems as any)("hoa_members", {
        filter: {
          organization: { _eq: orgId },
          status: { _eq: "active" },
          user: { email: { _eq: email } },
        },
        fields: ["id", "user.id", "user.first_name", "user.last_name"],
        limit: 1,
      })
    )) as any[];
    const user = members?.[0]?.user;
    if (!user || typeof user !== "object" || !isRecordId(user.id)) throw notFound;
    await directus().request(updateItem("hoa_requests", payload.request_id, { assigned_to: user.id } as any));
    return {
      result: { requestId: payload.request_id, assignedTo: `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim() },
      undo: { kind: "restore", collection: "hoa_requests", id: payload.request_id, values: { assigned_to: prev.assigned_to ?? null } },
    };
  },

  async update_member_field({ payload, orgId }) {
    const ALLOWED = new Set(["phone", "email", "company"]);
    if (!ALLOWED.has(payload.field)) throw new Error(`The field "${payload.field}" can't be changed this way.`);
    const prev = await requireOrgRow("hoa_members", payload.member_id, orgId, ["id", payload.field]);
    await directus().request(updateItem("hoa_members", payload.member_id, { [payload.field]: payload.value } as any));
    return {
      result: { memberId: payload.member_id, field: payload.field, value: payload.value },
      undo: { kind: "restore", collection: "hoa_members", id: payload.member_id, values: { [payload.field]: prev[payload.field] ?? null } },
    };
  },

  async log_violation({ payload, orgId, userId }) {
    const member = await optionalOrgRowId("hoa_members", payload.member_id, orgId, ACTIVE_MEMBER);
    const created = (await createAs("hoa_requests", {
      organization: orgId,
      type: "violation",
      title: payload.title,
      description: sanitizeRichText(payload.description) || null,
      member,
      priority: payload.priority ?? null,
      status: "open",
    }, userId)) as { id: string };
    return { result: { requestId: created.id }, undo: { kind: "delete", collection: "hoa_requests", id: created.id } };
  },

  async assign_vendor({ payload, orgId }) {
    await requireOrgRow("hoa_projects", payload.project_id, orgId, ["id"]);
    await requireOrgRow("hoa_vendors", payload.vendor_id, orgId, ["id"]);
    const created = (await directus().request(
      createItem("hoa_projects_vendors", {
        hoa_projects_id: payload.project_id,
        hoa_vendors_id: payload.vendor_id,
        role: payload.role ?? null,
      } as any)
    )) as { id: string };
    return { result: { linkId: created.id }, undo: { kind: "delete", collection: "hoa_projects_vendors", id: String(created.id) } };
  },

  async schedule_meeting({ payload, orgId, userId }) {
    const type = ["board", "annual", "special", "committee"].includes(payload.type) ? payload.type : null;
    const created = (await createAs("hoa_meetings", {
      organization: orgId,
      title: payload.title,
      meeting_date: payload.meeting_date ?? null,
      type,
      location: payload.location ?? null,
      agenda: payload.agenda ?? null,
      status: "scheduled",
      is_published: false,
      // The community's default; the person who publishes the draft can change it.
      target_audience: newMeetingAudience(type, (await loadFeatureOrg(orgId)).modules),
    }, userId)) as { id: string };
    return { result: { meetingId: created.id }, undo: { kind: "delete", collection: "hoa_meetings", id: created.id } };
  },

  async set_due_date({ payload, orgId }) {
    const collection = payload.task_id ? "hoa_tasks" : "hoa_requests";
    const id = payload.task_id || payload.request_id;
    const prev = await requireOrgRow(collection, id, orgId, ["id", "due_date"]);
    await directus().request(updateItem(collection as any, id, { due_date: payload.due_date } as any));
    return {
      result: { collection, id, dueDate: payload.due_date, previousDueDate: prev.due_date },
      undo: { kind: "restore", collection, id, values: { due_date: prev.due_date ?? null } },
    };
  },

  // ── outbound → always create a DRAFT a human finalizes (never auto-sent) ──────
  async send_email({ payload, orgId, userId }) {
    const created = (await createAs("hoa_emails", {
      organization: orgId,
      subject: payload.subject,
      content: payload.body_html,
      email_type: "basic",
      content_mode: "visual",
      status: "draft",
      visibility: "private",
      recipient_filter: ["all", "owners", "tenants"].includes(payload.audience) ? payload.audience : "all",
    }, userId)) as { id: string };
    return { result: { emailId: created.id }, undo: { kind: "delete", collection: "hoa_emails", id: created.id } };
  },

  // An announcement and a board note are drafted where a person can open and send
  // them: Communications (hoa_emails), as an email is. The old hoa_announcements
  // draft had no screen that listed, opened or published it.
  async post_announcement({ payload, orgId, userId }) {
    const created = (await createAs("hoa_emails", {
      organization: orgId,
      subject: payload.title,
      content: sanitizeRichText(asHtml(payload.content)),
      email_type: "announcement",
      content_mode: "visual",
      status: "draft",
      visibility: "private",
      recipient_filter: "all",
    }, userId)) as { id: string };
    return { result: { emailId: created.id }, undo: { kind: "delete", collection: "hoa_emails", id: created.id } };
  },

  async notify_board({ payload, orgId, userId }) {
    // The board is addressed the way Communications' own "@board" is read: the
    // published board seats held by active members here. The ids go in as a
    // custom list, so the draft can only ever reach those people. With nobody
    // in a seat there is nobody to address, and no draft is made: an empty or
    // approximate list must never turn into "all members".
    const ids = await boardMemberIds(orgId);
    if (!ids.length) throw new Error("No active board members are listed for this community, so there is no one to address this to.");
    const created = (await createAs("hoa_emails", {
      organization: orgId,
      subject: payload.subject,
      content: sanitizeRichText(asHtml(payload.body)),
      email_type: "basic",
      content_mode: "visual",
      status: "draft",
      visibility: "private",
      recipient_filter: "custom",
      recipient_ids: ids,
    }, userId)) as { id: string };
    return { result: { emailId: created.id }, undo: { kind: "delete", collection: "hoa_emails", id: created.id } };
  },
};

/** Plain text from the model as paragraphs; anything with tags is left for the sanitizer. */
function asHtml(text: unknown): string {
  const t = typeof text === "string" ? text : "";
  if (/<[a-z][^>]*>/i.test(t)) return t;
  return t
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** The members in a published board seat here: the people Communications' "@board" means. */
async function boardMemberIds(orgId: string): Promise<string[]> {
  const rows = (await directus().request(
    (readItems as any)("hoa_board_members", {
      filter: {
        hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } },
        status: { _eq: "published" },
      },
      fields: [{ hoa_member: ["id"] }],
      limit: -1,
    })
  )) as Array<{ hoa_member?: { id?: string | number | null } | null }>;
  return [...new Set(rows.map((r) => r.hoa_member?.id).filter((id): id is string | number => id != null && id !== "").map(String))];
}

// ── proposal building (resolve ids, build payload + preview + title) ────────────

/** Fill omitted target ids from the focused entity so "mark this resolved" works. */
function resolveTargets(key: string, input: Record<string, any>, ctx: ProposeContext): Record<string, any> {
  const p = { ...input };
  const et = ctx.entityType;
  const eid = ctx.entityId ? String(ctx.entityId) : null;
  if (!eid) return p;
  const isReq = et === "request" || et === "violation" || et === "ticket";
  if (key === "update_request_status" && !p.request_id && isReq) p.request_id = eid;
  if (key === "assign_request" && !p.request_id && isReq) p.request_id = eid;
  if (key === "update_member_field" && !p.member_id && et === "member") p.member_id = eid;
  if (key === "assign_vendor" && !p.project_id && et === "project") p.project_id = eid;
  if (key === "assign_vendor" && !p.vendor_id && et === "vendor") p.vendor_id = eid;
  if (key === "set_due_date" && !p.task_id && !p.request_id && isReq) p.request_id = eid;
  if (key === "add_comment" && !p.target_id && isReq) {
    p.target_id = eid;
    p.target_collection = p.target_collection || "hoa_requests";
  }
  if ((key === "create_request" || key === "log_violation") && !p.member_id && et === "member") p.member_id = eid;
  if (key === "create_task" && !p.request_id && !p.project_id && isReq) p.request_id = eid;
  if (key === "create_task" && !p.project_id && !p.request_id && et === "project") p.project_id = eid;
  return p;
}

/** Human-readable one-liner for the ai_actions row + activity feed. */
function titleFor(def: ActionDef, p: Record<string, any>): string {
  switch (def.key) {
    case "create_task": return `Create task “${p.title}”`;
    case "add_comment": return "Add an internal note";
    case "create_request": return `Open ${p.type || "request"} “${p.title}”`;
    case "update_request_status": return `Set request status to ${p.status}`;
    case "assign_request": return `Assign request to ${p.assignee_email}`;
    case "update_member_field": return `Update member ${p.field}`;
    case "log_violation": return `Log violation “${p.title}”`;
    case "assign_vendor": return "Assign a vendor to the project";
    case "schedule_meeting": return `Schedule “${p.title}”`;
    case "set_due_date": return `Set due date ${p.due_date}`;
    case "send_email": return `Draft email: “${p.subject}”`;
    case "post_announcement": return `Draft announcement: “${p.title}”`;
    case "notify_board": return `Draft board note: “${p.subject}”`;
    default: return def.label;
  }
}

/** A compact, human preview object the approval card renders. */
function previewFor(def: ActionDef, p: Record<string, any>): Record<string, any> {
  const base = { kind: def.key, label: def.label };
  const clip = (s: any, n = 400) => (s == null ? "" : String(s).slice(0, n));
  switch (def.key) {
    case "create_task": return { ...base, title: p.title, description: clip(p.description), priority: p.priority, dueDate: p.due_date };
    case "add_comment": return { ...base, body: clip(p.body), isInternal: p.is_internal !== false };
    case "create_request": return { ...base, title: p.title, type: p.type, priority: p.priority, description: clip(p.description) };
    case "update_request_status": return { ...base, status: p.status };
    case "assign_request": return { ...base, assigneeEmail: p.assignee_email };
    case "update_member_field": return { ...base, field: p.field, value: clip(p.value, 120) };
    case "log_violation": return { ...base, title: p.title, priority: p.priority, description: clip(p.description) };
    case "assign_vendor": return { ...base, role: p.role };
    case "schedule_meeting": return { ...base, title: p.title, meetingDate: p.meeting_date, type: p.type, location: p.location, agenda: clip(p.agenda) };
    case "set_due_date": return { ...base, dueDate: p.due_date };
    case "send_email": return { ...base, subject: p.subject, audience: p.audience || "all", bodyHtml: clip(p.body_html, 1200), note: "Creates a reviewable draft — you send it." };
    case "post_announcement": return { ...base, title: p.title, announcementType: p.announcement_type || "general", content: clip(p.content, 1200), note: "Creates a draft email to all members — you send it." };
    case "notify_board": return { ...base, subject: p.subject, body: clip(p.body, 1200), note: "Creates a draft email to the board members only — you send it." };
    default: return base;
  }
}

/** The entity a proposal is about (for feed grouping), best-effort. */
function entityRefFor(key: string, p: Record<string, any>, ctx: ProposeContext): { type: string | null; id: string | null } {
  if (p.request_id) return { type: "request", id: String(p.request_id) };
  if (p.member_id) return { type: "member", id: String(p.member_id) };
  if (p.project_id) return { type: "project", id: String(p.project_id) };
  if (p.task_id) return { type: "task", id: String(p.task_id) };
  if (ctx.entityType && ctx.entityId) return { type: ctx.entityType, id: String(ctx.entityId) };
  return { type: null, id: null };
}

/** Recompute the preview + title for an edited payload (used by the edit route). */
export function buildProposalDisplay(actionType: string, payload: Record<string, any>): { preview: Record<string, any>; title: string } | null {
  const def = actionByKey(actionType);
  if (!def) return null;
  return { preview: previewFor(def, payload), title: titleFor(def, payload) };
}

/** Write a pending ai_actions row. Returns the id, or null on failure (never throws). */
export async function logAiAction(row: Record<string, any>): Promise<string | null> {
  try {
    const created = (await directus().request(createItem("ai_actions", row as any))) as { id: string };
    return created?.id ?? null;
  } catch (err: any) {
    console.warn("logAiAction failed:", err?.message || err);
    return null;
  }
}

/**
 * Propose a tool call: build + validate, write a pending row, and (only for
 * non-outbound actions the org's tier allows) auto-run it. Returns a summary the
 * chat loop feeds back to the model as the tool result.
 */
export async function proposeAction(
  toolName: string,
  input: Record<string, any>,
  ctx: ProposeContext
): Promise<ProposeResult> {
  const def = actionByKey(toolName);
  if (!def || !isKnownAction(toolName)) {
    return { success: false, summary: "", error: `Unknown action "${toolName}".` };
  }

  try {
    const payload = resolveTargets(toolName, input, ctx);

    // Validate the minimum a target-bound action needs (so we don't queue a
    // proposal that's guaranteed to fail on approve).
    if ((toolName === "update_request_status" || toolName === "assign_request") && !payload.request_id) {
      return { success: false, summary: "", error: "No request in view to act on — open a request first." };
    }
    if (toolName === "update_member_field" && !payload.member_id) {
      return { success: false, summary: "", error: "No member in view to update." };
    }
    if (toolName === "assign_vendor" && (!payload.project_id || !payload.vendor_id)) {
      return { success: false, summary: "", error: "Assigning a vendor needs both a project and a vendor in context." };
    }
    if (toolName === "set_due_date" && !payload.task_id && !payload.request_id) {
      return { success: false, summary: "", error: "No task or request in view to set a due date on." };
    }

    const preview = previewFor(def, payload);
    const title = titleFor(def, payload);
    const ent = entityRefFor(toolName, payload, ctx);

    const actionId = await logAiAction({
      organization: ctx.orgId,
      action_type: toolName,
      status: "pending",
      category: def.category,
      risk: def.risk,
      outbound: def.outbound,
      payload,
      preview,
      title,
      entity_type: ent.type,
      entity_id: ent.id,
      conversation: ctx.conversationId ?? null,
      session_id: ctx.sessionId ?? null,
      requested_by: ctx.userId ?? null,
    });

    if (!actionId) {
      return { success: false, summary: "", error: "Couldn't record the proposal." };
    }

    // Trust dial: auto-run low-risk internal actions when the org allows it.
    // Outbound actions never auto-run (shouldAutoApprove hard-caps that).
    const tier = (ctx.autonomyTier ?? DEFAULT_AUTONOMY_TIER) as AutonomyTier;
    if (shouldAutoApprove(def, tier)) {
      try {
        const decided = await decideAiAction({
          id: actionId,
          decision: "approve",
          userId: ctx.userId,
          verifyOrg: async () => {}, // proposer already scoped to this org
          orgId: ctx.orgId,
          autoApproved: true,
        });
        if (decided.status === "executed") {
          return {
            success: true,
            actionId,
            status: "executed",
            summary: `Done automatically (trust level ${tier}): ${title}. It's in your Review list if you want to undo it.`,
          };
        }
      } catch {
        /* auto-run failed → leave it pending for a human */
      }
    }

    return {
      success: true,
      actionId,
      status: "pending",
      summary: `Queued for your review: ${title}. Nothing has happened yet — it's waiting for you to approve it.`,
    };
  } catch (err: any) {
    return { success: false, summary: "", error: err?.message || "Could not propose the action." };
  }
}

// ── decide (approve / reject) ──────────────────────────────────────────────────

export interface DecideInput {
  id: string;
  decision: "approve" | "reject";
  userId: string | null;
  /** A batch rebuilds the person's lessons once after its loop, not once per card. */
  skipLessons?: boolean;
  /** Confirms the row's org belongs to the caller (throws to deny). */
  verifyOrg: (orgId: string) => Promise<unknown> | unknown;
  /** When the caller already knows the org (the proposer), skip re-verify. */
  orgId?: string;
  /**
   * True when the trust dial ran this rather than a person approving it. The
   * ledger says which, out loud — "the assistant did this because your board
   * allows it to" is a different sentence from "because Nina said yes".
   */
  autoApproved?: boolean;
  /**
   * Refuse to APPROVE an outbound proposal here, leaving it pending: it is
   * approved on its own card, one at a time. A batch sets this; rejecting is
   * unaffected. The refusal is a 409 carrying `data.held`.
   */
  holdOutbound?: boolean;
}

export interface DecideResult {
  id: string;
  status: "executed" | "rejected";
  result?: Record<string, any>;
  error?: string;
}

/**
 * The one guard both approval and auto-run go through. Loads the row, verifies
 * the org, refuses anything not `pending` (no double-execute), then rejects or
 * runs the executor. On executor failure the row is marked `failed` and the
 * error surfaces.
 */
export async function decideAiAction(input: DecideInput): Promise<DecideResult> {
  const { id, decision, userId, verifyOrg } = input;
  const row = (await directus().request(
    readItem("ai_actions", id, {
      // title/category/risk/outbound/entity are read for the ledger entry: it
      // has to read correctly years later, next to none of these rows.
      fields: [
        "id",
        "organization",
        "action_type",
        "status",
        "payload",
        "title",
        "category",
        "risk",
        "outbound",
        "entity_type",
        "entity_id",
      ],
    })
  )) as any;
  if (!row) throw createError({ statusCode: 404, message: "Action not found" });

  const orgId = typeof row.organization === "string" ? row.organization : row.organization?.id;
  await verifyOrg(orgId);

  if (row.status !== "pending") {
    throw createError({ statusCode: 409, message: `Action already ${row.status}` });
  }

  if (input.holdOutbound && decision === "approve" && (row.outbound === true || actionByKey(row.action_type)?.outbound)) {
    throw createError({
      statusCode: 409,
      message: "This one reaches people, so it is approved on its own card.",
      data: { held: true },
    });
  }

  // `approved_by` means "the person who decided", and on an auto-run there
  // wasn't one — the org's dial decided. Attributing it to whoever's chat turn
  // happened to propose it would be a small lie with a real consequence: the
  // trust streak in `core/shared/ai/trust.ts` counts these rows, so a tier-2 org
  // would bootstrap itself toward tier 3 on the strength of its own automation.
  // The ledger records auto-runs separately and says "automatic" out loud.
  const nowStamp = { approved_by: input.autoApproved ? null : (userId ?? null) };

  if (decision === "reject") {
    await directus().request(updateItem("ai_actions", id, { status: "rejected", ...nowStamp } as any));
    if (!input.autoApproved && !input.skipLessons) await rebuildLessons(userId, orgId);
    return { id, status: "rejected" };
  }

  const executor = EXECUTORS[row.action_type];
  if (!executor) {
    await directus().request(
      updateItem("ai_actions", id, { status: "failed", error_message: "No executor for this action.", ...nowStamp } as any)
    );
    throw createError({ statusCode: 400, message: "This action can't be executed." });
  }

  try {
    const { result, undo } = await executor({ payload: row.payload || {}, orgId, userId });
    const stored = undo ? { ...result, _undo: undo } : result;
    await directus().request(
      updateItem("ai_actions", id, { status: "executed", result: stored, ...nowStamp } as any)
    );

    // The community's record of what the assistant did on its behalf. Written
    // HERE because this is the single point every execution passes through —
    // auto-approved runs included — so there is no lane that escapes the ledger.
    await recordAiActionInLedger(orgId, row, {
      kind: "executed",
      approval: input.autoApproved ? "automatic" : "human",
      userId,
    });

    if (!input.autoApproved && !input.skipLessons) await rebuildLessons(userId, orgId);
    return { id, status: "executed", result: stored };
  } catch (err: any) {
    await directus().request(
      updateItem("ai_actions", id, { status: "failed", error_message: err?.message || "Execution failed", ...nowStamp } as any)
    );
    if (!input.autoApproved && !input.skipLessons) await rebuildLessons(userId, orgId);
    // Mark it failed, then surface the reason. proposeAction's auto-run wraps
    // this in a try/catch, so a failed auto-run simply leaves the row failed.
    throw createError({ statusCode: 422, message: err?.message || "Execution failed" });
  }
}

// ── undo ────────────────────────────────────────────────────────────────────────

const NOT_UNDOABLE: Record<string, string> = {
  scheduled: "This email is scheduled, so it can't be undone here. Cancel it in Communications.",
  sending: "This email is being sent, so it can't be undone.",
  sent: "This email has already been sent, so it can't be undone.",
  published: "This has already been published, so it can't be undone.",
};

/**
 * Throws a 409 unless the created email or announcement is still a draft in this
 * community. Returns true when the row is already gone.
 */
async function assertStillDraft(collection: string, rowId: string, orgId: string | null): Promise<boolean> {
  let target: any;
  try {
    target = await directus().request(readItem(collection as any, rowId, { fields: ["id", "organization", "status"] } as any));
  } catch (err: any) {
    // Directus answers 403 for a row that does not exist.
    const status = err?.response?.status ?? err?.status ?? err?.statusCode;
    if (status === 403 || status === 404) return true;
    throw createError({ statusCode: 500, message: "Couldn't check the draft, so nothing was undone. Try again." });
  }
  if (!target) return true;
  const targetOrg = typeof target.organization === "string" ? target.organization : target.organization?.id;
  if (orgId && targetOrg && targetOrg !== orgId) {
    throw createError({ statusCode: 409, message: "That draft isn't in this community, so it can't be undone." });
  }
  if (target.status !== "draft") {
    throw createError({
      statusCode: 409,
      message: NOT_UNDOABLE[String(target.status)] ?? "This has already moved past a draft, so it can't be undone.",
    });
  }
  return false;
}

/**
 * Revert an executed action using the undo info its executor captured. Deletes a
 * created row, or restores prior field values. Idempotent-ish: re-running after
 * an undo is a no-op. The row stays `executed` with `result._undone` stamped.
 */
export async function undoAiAction(input: {
  id: string;
  userId: string | null;
  verifyOrg: (orgId: string) => Promise<unknown> | unknown;
}): Promise<{ id: string; undone: boolean }> {
  const { id, verifyOrg } = input;
  const row = (await directus().request(
    readItem("ai_actions", id, {
      fields: [
        "id",
        "organization",
        "status",
        "result",
        "action_type",
        "title",
        "entity_type",
        "entity_id",
      ],
    })
  )) as any;
  if (!row) throw createError({ statusCode: 404, message: "Action not found" });

  const orgId = typeof row.organization === "string" ? row.organization : row.organization?.id;
  await verifyOrg(orgId);

  if (row.status !== "executed") {
    throw createError({ statusCode: 409, message: "Only an executed action can be undone." });
  }
  const undo = row.result?._undo as UndoInfo | undefined;
  if (row.result?._undone) return { id, undone: true };
  if (!undo) throw createError({ statusCode: 400, message: "This action can't be undone." });

  // An email or announcement draft may have been sent, scheduled or published
  // since. Deleting it then would erase the record of something that went out.
  // A row that is already gone has nothing to delete: the undo is stamped, since
  // the draft is not there, and no delete is sent.
  let alreadyGone = false;
  if (undo.kind === "delete" && (undo.collection === "hoa_emails" || undo.collection === "hoa_announcements")) {
    alreadyGone = await assertStillDraft(undo.collection, undo.id, orgId);
  }

  try {
    if (alreadyGone) {
      /* nothing to remove */
    } else if (undo.kind === "delete") {
      await directus().request(deleteItem(undo.collection as any, undo.id));
    } else {
      await directus().request(updateItem(undo.collection as any, undo.id, undo.values as any));
    }
  } catch (err: any) {
    throw createError({ statusCode: 500, message: err?.message || "Undo failed" });
  }

  await directus().request(
    updateItem("ai_actions", id, { result: { ...row.result, _undone: true, _undoneAt: new Date().toISOString() } } as any)
  );

  // The correction, as its own entry. An undo the reader cannot see would leave
  // the execution entry saying the assistant did something that was reversed
  // two minutes later — true, and materially misleading.
  await recordAiActionInLedger(orgId, row, { kind: "undone", userId: input.userId });

  return { id, undone: true };
}

// ── the ledger's copy ───────────────────────────────────────────────────────────

/**
 * Write the Community Ledger entry for an AI action.
 *
 * Never throws. The action has already happened by the time this runs, and
 * failing the caller would report an error on work that landed — the same call
 * the transition executor and the grant-change route make, with the difference
 * that there is no human here to tell. It logs loudly instead.
 */
async function recordAiActionInLedger(
  orgId: string | null | undefined,
  row: any,
  opts: { kind: "executed"; approval: "human" | "automatic"; userId: string | null }
    | { kind: "undone"; userId: string | null }
) {
  if (!orgId) return;

  try {
    const [orgs, users] = await Promise.all([
      directus().request(
        readItems("hoa_organizations", {
          filter: { id: { _eq: orgId } },
          fields: ["name"],
          limit: 1,
        })
      ) as Promise<any[]>,
      // `readUsers`, not `readItems` — the SDK refuses core collections, and
      // this only surfaces at runtime. It cost a live run to find.
      opts.userId
        ? (directus().request(
            readUsers({
              filter: { id: { _eq: opts.userId } },
              fields: ["first_name", "last_name", "email"],
              limit: 1,
            })
          ) as Promise<any[]>)
        : Promise.resolve([]),
    ]);

    const u = users?.[0];
    const actor = {
      userId: opts.userId ?? null,
      name:
        [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() ||
        u?.email ||
        // Only reachable for an action with no requesting user at all; the
        // sentence still has to read like a sentence.
        "The assistant",
      email: u?.email ?? null,
    };

    const action = {
      actionId: String(row.id),
      actionType: String(row.action_type ?? ""),
      title: row.title ?? "",
      category: row.category ?? null,
      risk: row.risk ?? null,
      outbound: row.outbound === true,
      entityType: row.entity_type ?? null,
      entityId: row.entity_id ?? null,
    };

    const organizationName = orgs?.[0]?.name ?? null;
    const occurredAt = new Date().toISOString();

    const entry =
      opts.kind === "executed"
        ? buildAiActionEntry({
            organizationId: orgId,
            organizationName,
            action,
            status: "executed",
            approval: opts.approval,
            actor,
            occurredAt,
          })
        : buildAiActionUndoneEntry({
            organizationId: orgId,
            organizationName,
            action,
            undone: true,
            actor,
            occurredAt,
          });

    if (entry) await writeAuditEntry(entry);
  } catch (err) {
    console.error("[ai-actions] ledger write failed for action", row?.id, err);
  }
}
