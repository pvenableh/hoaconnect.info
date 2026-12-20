/**
 * Board approvals (docs/spec-decision-track.md, slice 1): the reads, the shape
 * the routes answer, the sign-off an idea's approval leaves and the copy of a
 * chosen option's files into a project. No Directus policy reads or writes the
 * collection, so every read and write is the app's token with the community in
 * the filter.
 */
import { createItem, readAssetArrayBuffer, updateItems } from "@directus/sdk";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import { closeSpecs } from "./decision-close";
import { decisionFileSpecs } from "./decision-files";
import { uuidV5 } from "./decision-ids";
import { removeProjectFiles, storeProjectFile } from "./project-files";
import { decisionResult } from "#core/shared/decisions/view";
import { refId } from "#core/shared/decisions/records";
import { approvalMotion, costOf, decisionProjectDraft, type ProjectDraft } from "#core/shared/track/handoff";
import { buildBoardApprovalEntry } from "#core/shared/ledger/entries";
import { fullName } from "#core/shared/members/display-name";
import { statusOfApproval } from "#core/shared/track/approval";
import { MAX_MOTION_LENGTH } from "#core/shared/track/records";

export const APPROVAL_FIELDS = [
  "id", "organization", "option_id", "option_label", "option_cost", "motion", "method", "status",
  "yes", "no", "abstain", "decided_at", "note", "date_created",
  "decision.id", "decision.title",
  "idea.id", "idea.title",
  "meeting.id", "meeting.title", "meeting.meeting_date", "meeting.type", "meeting.status", "meeting.quorum", "meeting.organization",
  "moved_by.id", "moved_by.first_name", "moved_by.last_name",
  "seconded_by.id", "seconded_by.first_name", "seconded_by.last_name",
  "project.id", "project.title",
  "decided_by.id", "decided_by.first_name", "decided_by.last_name",
] as const;

/** One approval per decision, and one per idea that never had one: a double click cannot make two. */
export const decisionApprovalId = (pollId: string) => uuidV5(`approval:decision:${pollId}`);
export const ideaApprovalId = (ideaId: string) => uuidV5(`approval:idea:${ideaId}`);

export function approvalsSpec(orgId: string, filter: Record<string, unknown>): ReadSpec {
  return { collection: "hoa_board_approvals", filter: { organization: { _eq: orgId }, ...filter }, fields: [...APPROVAL_FIELDS], sort: ["-date_created"], limit: 5 };
}

/** The approvals an idea has, by the idea. Its decision's are found by `ideaApprovals`. */
export function ideaApprovalsSpec(orgId: string, ideaId: string): ReadSpec {
  return approvalsSpec(orgId, { idea: { _eq: ideaId } });
}

/**
 * The approvals an idea has, directly or through the decision it was put to:
 * one made before the idea was linked to the decision names the decision only.
 * `found` is what `ideaApprovalsSpec` read in the caller's batch; the decision
 * is read only when that found none. A decision's approval with no `idea` gets
 * this one, so the next read finds it by the idea.
 */
export async function ideaApprovals(orgId: string, idea: any, found: readonly any[] | undefined): Promise<any[]> {
  if (found?.length) return [...found];
  const pollId = refId(idea?.decision);
  if (!pollId) return [];
  const rows = (await readItemsBatch({ by_decision: approvalsSpec(orgId, { decision: { _eq: pollId } }) })).by_decision ?? [];
  const out: any[] = [];
  for (const row of rows) {
    if (row.idea?.id && String(row.idea.id) !== String(idea.id)) continue; // another idea's
    if (!row.idea?.id) {
      const set = await updateApprovalIf(orgId, String(row.id), { idea: { _null: true } }, { idea: String(idea.id) }).catch((e: any) => {
        console.error("[board-approvals] idea not set on the approval:", e?.message ?? e);
        return false;
      });
      out.push(set ? { ...row, idea: { id: String(idea.id), title: String(idea.title ?? "") } } : row);
    } else out.push(row);
  }
  return out;
}

const linked = (v: unknown): { id: string; title: string } | null =>
  v && typeof v === "object" && (v as any).id ? { id: String((v as any).id), title: String((v as any).title ?? "") } : null;

const personOf = (v: any): { id: string; name: string } | null =>
  v && typeof v === "object" && v.id ? { id: String(v.id), name: `${v.first_name ?? ""} ${v.last_name ?? ""}`.trim() } : null;

/** The meeting an approval is on: id, title and when, so a page can say "the 14 January meeting". */
const meetingOf = (v: any) =>
  v && typeof v === "object" && v.id
    ? { id: String(v.id), title: String(v.title ?? ""), date: (v.meeting_date ?? null) as string | null, type: (v.type ?? null) as string | null, status: (v.status ?? null) as string | null, quorum: (v.quorum ?? null) as string | null }
    : null;

export function approvalOut(row: any) {
  if (!row) return null;
  const by = row.decided_by && typeof row.decided_by === "object" ? row.decided_by : null;
  return {
    id: String(row.id),
    motion: String(row.motion ?? ""),
    method: String(row.method ?? "sign_off"),
    status: statusOfApproval(row.status),
    optionLabel: row.option_label ?? null,
    optionCost: costOf(row.option_cost),
    yes: Number(row.yes ?? 0),
    no: Number(row.no ?? 0),
    abstain: Number(row.abstain ?? 0),
    note: row.note ?? null,
    decidedAt: row.decided_at ?? null,
    decidedByName: by ? `${by.first_name ?? ""} ${by.last_name ?? ""}`.trim() || null : null,
    decision: linked(row.decision),
    idea: linked(row.idea),
    meeting: meetingOf(row.meeting),
    movedBy: personOf(row.moved_by),
    secondedBy: personOf(row.seconded_by),
    project: linked(row.project),
  };
}

// ── The decision behind an approval ─────────────────────────────────────────

/** The decision with its options, tally and option files, as one batch. */
export function handoffSpecs(orgId: string, pollId: string): Record<string, BatchSpec> {
  return { ...closeSpecs(orgId, pollId), ...decisionFileSpecs(orgId, pollId) };
}

export interface HandoffFile {
  readonly id: string;
  readonly kind: "image" | "attachment";
  readonly name: string;
  readonly type: string | null;
}

export function handoffOf(rows: Partial<Record<string, any[]>>) {
  const decision = rows.dec_poll?.[0] ?? null;
  if (!decision) return null;
  const options = rows.dec_options ?? [];
  const result = decisionResult({ decision, options, votes: rows.dec_votes ?? [], eligible: rows.dec_eligible ?? [] });
  const closed = decision.status === "closed";
  const chosenKey = closed && result.outcome.outcome === "chosen" ? (result.outcome.chosen?.key ?? null) : null;

  const filesOf = (option: any): HandoffFile[] =>
    (["image", "attachment"] as const).flatMap((kind) =>
      ((kind === "image" ? rows.dec_images : rows.dec_attachments) ?? [])
        .filter((r: any) => refId(r.hoa_poll_options_id) === String(option.id))
        .map((r: any) => r.directus_files_id)
        .filter((f: any) => f?.id)
        .map((f: any) => ({ id: String(f.id), kind, name: String(f.title || f.filename_download || kind), type: f.type ?? null }))
    );

  return {
    decision,
    closed,
    organizationName: rows.dec_org?.[0]?.name ?? null,
    outcome: closed ? result.outcome.outcome : null,
    sentence: closed ? result.outcome.sentence : null,
    chosenKey,
    options: options.map((o: any, i: number) => ({
      key: String(o.key),
      label: String(o.label ?? ""),
      cost: costOf(o.cost),
      motion: approvalMotion({ kind: decision.kind, audience: decision.target_audience, position: i + 1, label: String(o.label ?? ""), cost: o.cost }),
    })),
    draftFor(key: string | null | undefined): { draft: ProjectDraft; files: HandoffFile[] } {
      const option = options.find((o: any) => String(o.key) === key) ?? null;
      return {
        draft: decisionProjectDraft({ title: decision.title, description: decision.description, optionCount: options.length, option }),
        files: option ? filesOf(option) : [],
      };
    },
  };
}

// ── The sign-off an idea's approval leaves ──────────────────────────────────

/**
 * The idea page's Approve button: a passed `sign_off` approval, made or
 * completed, and its `board_approval_passed` ledger row, built as the decide
 * route builds it so the record is the same either way. A sign-off is a board
 * seat's or an admin's (`decides`): whoever else runs ideas approves the idea
 * and leaves no board record. A passed one is left as it is, and so is a failed
 * one: that answer is final, and the ledger already carries it. The idea is
 * approved whatever happens here, so a failed approval write is logged and not
 * thrown; a failed ledger write is returned (`recorded: false`) for the route
 * to report. Null when nothing was written.
 */
export async function recordIdeaSignOff(
  orgId: string,
  idea: any,
  existing: readonly any[],
  who: { userId: string; sessionUser: any; me: any; organizationName: string | null },
  note: string | null,
  decides: boolean
): Promise<{ recorded: boolean; error: string | null } | null> {
  if (!decides) return null;
  if (existing.some((a) => a.status === "passed" || a.status === "failed")) return null;
  // A motion the board votes on is answered by the vote, not by this button.
  if (existing.some((a) => String(a.method ?? "sign_off") !== "sign_off")) return null;
  const { userId } = who;
  const decidedAt = new Date().toISOString();
  const decided = { status: "passed", method: "sign_off", decided_at: decidedAt, decided_by: userId, note };
  let row: any;
  try {
    const current = existing[0];
    if (current) {
      // Only while it is still open as read: the board panel may be answering it.
      if (!(await updateApprovalIf(orgId, String(current.id), { status: { _in: ["pending", "tabled"] } }, decided))) return null;
      row = { ...current, ...decided };
    } else {
      const pollId = refId(idea.decision);
      // A vote that chose an option: the sign-off approves that option, as the
      // board panel's would, so its project takes the option's cost and files.
      const handoff = pollId ? handoffOf(await readItemsBatch(handoffSpecs(orgId, pollId))) : null;
      const chosen = handoff?.chosenKey ? (handoff.options.find((o) => o.key === handoff.chosenKey) ?? null) : null;
      row = {
        id: pollId ? decisionApprovalId(pollId) : ideaApprovalId(String(idea.id)),
        organization: orgId,
        decision: pollId ? { id: pollId, title: String(idea.decision?.title ?? "") } : null,
        idea: { id: String(idea.id), title: String(idea.title ?? "") },
        option_id: chosen?.key ?? null,
        option_label: chosen?.label ?? null,
        option_cost: chosen?.cost ?? null,
        motion: (chosen?.motion ?? `Approve the idea: ${String(idea.title ?? "").trim()}`).slice(0, MAX_MOTION_LENGTH),
        ...decided,
      };
      await getTypedDirectus().request(createItem("hoa_board_approvals" as any, { ...row, decision: pollId, idea: idea.id } as any));
    }
  } catch (e: any) {
    console.error("[board-approvals] sign-off not recorded for idea", idea?.id, e?.message ?? String(e));
    return null;
  }
  try {
    const out = approvalOut({ ...row, decided_by: { id: userId, first_name: who.me?.first_name, last_name: who.me?.last_name } })!;
    const u = who.sessionUser;
    await writeAuditEntry(
      buildBoardApprovalEntry({
        organizationId: orgId,
        organizationName: who.organizationName,
        approval: { approvalId: out.id, ...out },
        status: "passed",
        note,
        actor: { userId, name: fullName(who.me) || fullName(u) || u?.email || "A board member", email: u?.email ?? null },
        occurredAt: decidedAt,
      })
    );
    return { recorded: true, error: null };
  } catch (e: any) {
    console.error("[board-approvals] sign-off ledger write failed:", e);
    return { recorded: false, error: e?.message || "The approval was saved but could not be recorded in the ledger." };
  }
}

// ── The files ───────────────────────────────────────────────────────────────

/**
 * Copy an option's images and PDFs as project record files, so deleting the
 * decision leaves the project whole. One that fails is named, not fatal.
 */
export async function copyOptionFiles(orgId: string, userId: string, projectId: string, files: readonly HandoffFile[]): Promise<{ copied: number; failed: string[] }> {
  const directus = getTypedDirectus();
  let copied = 0;
  const failed: string[] = [];
  for (const file of files) {
    let storedId: string | null = null;
    try {
      const data = Buffer.from((await directus.request((readAssetArrayBuffer as any)(file.id))) as ArrayBuffer);
      const stored = await storeProjectFile(orgId, userId, { name: "file", filename: file.name, type: file.type ?? undefined, data });
      storedId = stored.id;
      await directus.request(createItem("hoa_projects_files" as never, { hoa_projects_id: projectId, directus_files_id: stored.id } as never));
      copied++;
    } catch (e: any) {
      console.warn("[board-approvals] file not copied:", file.id, e?.message ?? String(e));
      if (storedId) await removeProjectFiles(orgId, [storedId]);
      failed.push(file.name);
    }
  }
  return { copied, failed };
}

// ── One write at a time ─────────────────────────────────────────────────────

/**
 * A write that lands only while the approval is still as the caller read it:
 * `oneApprovalAtATime` holds one process, this holds two (a board member on
 * a phone and another on a laptop). True when the row was written.
 */
export async function updateApprovalIf(orgId: string, id: string, when: Record<string, unknown>, patch: Record<string, unknown>): Promise<boolean> {
  const rows = await getTypedDirectus().request(
    (updateItems as any)("hoa_board_approvals", { filter: { id: { _eq: id }, organization: { _eq: orgId }, ...when }, limit: 1 }, patch, { fields: ["id"] })
  );
  return Array.isArray(rows) && rows.length > 0;
}

/** The approval as it is now, for a check made again inside the lock. */
export async function rereadApproval(orgId: string, id: string): Promise<any | null> {
  const rows = await readItemsBatch({ approval: approvalsSpec(orgId, { id: { _eq: id } }) });
  return rows.approval?.[0] ?? null;
}

const busy = new Set<string>();

/** 409 while the same approval is being written in this process (a double click). */
export async function oneApprovalAtATime<T>(id: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw createError({ statusCode: 409, statusMessage: "This is being saved already. Refresh to see it.", data: { reason: "changed" } });
  busy.add(id);
  try {
    return await fn();
  } finally {
    busy.delete(id);
  }
}
