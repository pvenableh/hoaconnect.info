// The reads behind the setup checklist (docs/spec-setup-progress.md): the org
// row with its site settings, and the five counts setupProgress needs, as one
// batch with the caller's standing. Shared by GET /api/org/setup-progress and
// POST /api/org/go-live, which refuse a non-admin before using any row.
import type { H3Event } from "h3";
import type { BatchSpec } from "./directus-graphql";
import { setupProgress, type SetupCounts, type SetupProgress } from "#core/shared/home/setup-progress";

export const SETUP_ORG_FIELDS = [
  "id",
  "declared_units",
  "modules",
  "connect_onboarding_status",
  "hero",
  "launched_at",
  "settings.logo",
  "settings.description",
] as const;

/** The batch: the org and five counts. `today` bounds the current board terms. */
export function setupProgressSpecs(orgId: string, today: string): Record<string, BatchSpec> {
  const org = { _eq: orgId };
  return {
    sp_org: { collection: "hoa_organizations", filter: { id: org }, fields: SETUP_ORG_FIELDS, limit: 1 },
    sp_units: { collection: "hoa_units", count: "*", filter: { organization: org, status: { _neq: "archived" } } },
    sp_members: { collection: "hoa_members", count: "*", filter: { organization: org, status: { _neq: "archived" } } },
    sp_invitations: {
      collection: "hoa_invitations",
      count: "*",
      filter: { organization: org, invitation_status: { _in: ["pending", "accepted"] } },
    },
    sp_board: {
      collection: "hoa_board_members",
      count: "*",
      filter: {
        _and: [
          { hoa_member: { organization: org } },
          { status: { _eq: "published" } },
          { _or: [{ term_start: { _lte: today } }, { term_start: { _null: true } }] },
          { _or: [{ term_end: { _gte: today } }, { term_end: { _null: true } }] },
        ],
      },
    },
    sp_dues: {
      collection: "payment_schedules",
      count: "*",
      filter: { organization: org, status: { _in: ["active", "paused"] } },
    },
  };
}

const countOf = (rows: any[] | undefined) => Number(rows?.[0]?.count ?? 0) || 0;

/** The batch's rows as setupProgress's inputs. */
export function setupInputsOf(r: Record<string, any[]>): { org: any; counts: SetupCounts } {
  return {
    org: r.sp_org?.[0] ?? null,
    counts: {
      units: countOf(r.sp_units),
      members: countOf(r.sp_members),
      invitations: countOf(r.sp_invitations),
      boardSeats: countOf(r.sp_board),
      duesSchedules: countOf(r.sp_dues),
    },
  };
}

/**
 * Reads the checklist for `orgId` and refuses (403) unless the caller is an
 * admin of that community; 404 when the community does not exist.
 */
export async function readSetupProgressAsAdmin(
  event: H3Event,
  orgId: string,
  now = new Date()
): Promise<{ org: any; counts: SetupCounts; progress: SetupProgress }> {
  const rows = await batchWithAccessSnapshot(event, orgId, setupProgressSpecs(orgId, now.toISOString().slice(0, 10)), "base");
  const admin = await checkAdminAccess(event, orgId);
  if (!admin.isAdmin) throw createError({ statusCode: 403, message: "Only an admin of this community can see its setup" });
  const { org, counts } = setupInputsOf(rows);
  if (!org) throw createError({ statusCode: 404, message: "Community not found" });
  return { org, counts, progress: setupProgress(org, counts) };
}
