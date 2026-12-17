// What a proposal's card shows: its one-line title and its preview object.
// Pure, so the server (proposeAction, the edit route) and the demo seed write
// the same shape and cannot drift. Moved here from core/server/utils/ai-actions.ts.
import { actionByKey, type ActionDef } from "./actions";

/** Human-readable one-liner for the ai_actions row + activity feed. */
export function titleFor(def: ActionDef, p: Record<string, any>): string {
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
export function previewFor(def: ActionDef, p: Record<string, any>): Record<string, any> {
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

/** Recompute the preview + title for an edited payload (used by the edit route). */
export function buildProposalDisplay(actionType: string, payload: Record<string, any>): { preview: Record<string, any>; title: string } | null {
  const def = actionByKey(actionType);
  if (!def) return null;
  return { preview: previewFor(def, payload), title: titleFor(def, payload) };
}
