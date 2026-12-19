/**
 * Board approvals (docs/spec-decision-track.md, slice 1): the reads, the shape
 * the routes answer, the sign-off an idea's approval leaves and the copy of a
 * chosen option's files into a project. No Directus policy reads or writes the
 * collection, so every read and write is the app's token with the community in
 * the filter.
 */
import { createItem, readAssetArrayBuffer, updateItem } from "@directus/sdk";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import { closeSpecs } from "./decision-close";
import { decisionFileSpecs } from "./decision-files";
import { uuidV5 } from "./decision-ids";
import { removeProjectFiles, storeProjectFile } from "./project-files";
import { decisionResult } from "#core/shared/decisions/view";
import { refId } from "#core/shared/decisions/records";
import { approvalMotion, costOf, decisionProjectDraft, type ProjectDraft } from "#core/shared/track/handoff";
import { statusOfApproval } from "#core/shared/track/approval";
import { MAX_MOTION_LENGTH } from "#core/shared/track/records";

export const APPROVAL_FIELDS = [
  "id", "organization", "option_id", "option_label", "option_cost", "motion", "method", "status",
  "yes", "no", "abstain", "decided_at", "note", "date_created",
  "decision.id", "decision.title",
  "idea.id", "idea.title",
  "meeting.id", "meeting.title",
  "project.id", "project.title",
  "decided_by.id", "decided_by.first_name", "decided_by.last_name",
] as const;

/** One approval per decision, and one per idea that never had one: a double click cannot make two. */
export const decisionApprovalId = (pollId: string) => uuidV5(`approval:decision:${pollId}`);
export const ideaApprovalId = (ideaId: string) => uuidV5(`approval:idea:${ideaId}`);

export function approvalsSpec(orgId: string, filter: Record<string, unknown>): ReadSpec {
  return { collection: "hoa_board_approvals", filter: { organization: { _eq: orgId }, ...filter }, fields: [...APPROVAL_FIELDS], sort: ["-date_created"], limit: 5 };
}

/** The approvals an idea has, directly or through the decision it was put to. */
export function ideaApprovalsSpec(orgId: string, ideaId: string): ReadSpec {
  return approvalsSpec(orgId, { idea: { _eq: ideaId } });
}

const linked = (v: unknown): { id: string; title: string } | null =>
  v && typeof v === "object" && (v as any).id ? { id: String((v as any).id), title: String((v as any).title ?? "") } : null;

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
    meeting: linked(row.meeting),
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
      motion: approvalMotion({ kind: decision.kind, position: i + 1, label: String(o.label ?? ""), cost: o.cost }),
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
 * completed. A passed one is left as it is. The idea is approved whatever
 * happens here, so a failure is logged and not thrown.
 */
export async function recordIdeaSignOff(orgId: string, idea: any, existing: readonly any[], userId: string, note: string | null): Promise<void> {
  if (existing.some((a) => a.status === "passed")) return;
  const decided = { status: "passed", method: "sign_off", decided_at: new Date().toISOString(), decided_by: userId, note };
  try {
    const directus = getTypedDirectus();
    const current = existing[0];
    if (current) {
      await directus.request(updateItem("hoa_board_approvals" as any, current.id, decided as any));
      return;
    }
    const pollId = refId(idea.decision);
    await directus.request(
      createItem(
        "hoa_board_approvals" as any,
        {
          id: pollId ? decisionApprovalId(pollId) : ideaApprovalId(String(idea.id)),
          organization: orgId,
          decision: pollId,
          idea: idea.id,
          motion: `Approve the idea: ${String(idea.title ?? "").trim()}`.slice(0, MAX_MOTION_LENGTH),
          ...decided,
        } as any
      )
    );
  } catch (e: any) {
    console.error("[board-approvals] sign-off not recorded for idea", idea?.id, e?.message ?? String(e));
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
