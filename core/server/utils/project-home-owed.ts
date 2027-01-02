/**
 * What each home still owes on a project (docs/plan-nested-projects.md §4.6):
 * typed by whoever may label Past Years, read by whoever reads the books, and
 * never sent to an owner. It changes no balance, charge or label. Nothing runs
 * until the schema is there (`homeOwedReady`).
 */
import type { H3Event } from "h3";
import { deleteItem, updateItem } from "@directus/sdk";
import { bankRefId, guardBank } from "#core/server/utils/bank";
import { createAs } from "#core/server/utils/create-as";
import { liveFieldsOf } from "#core/server/utils/directus-graphql";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { toCents } from "#core/shared/loans/view";
import type { HomeOwed } from "#core/shared/projects/home-owed";
import { isUuid } from "#core/shared/uuid";

const MOST = 99_999_999_99;

export const homeOwedReady = (): boolean => liveFieldsOf("project_home_owed", ["id"]).length > 0;

export const homeOwedSpec = (orgId: string, projectId: string) => ({
  collection: "project_home_owed",
  fields: ["id", "unit", "owed", "owed_on"],
  filter: { organization: { _eq: orgId }, project: { _eq: projectId } },
  limit: -1,
});

const centsOrNull = (v: unknown): number | null => (v == null || v === "" ? null : toCents(v as string));

export const homeOwedOut = (r: any): HomeOwed => ({
  unitId: String(bankRefId(r.unit)),
  owed: centsOrNull(r.owed) ?? 0,
  on: String(r.owed_on ?? "").slice(0, 10),
});

/** Save the homes sent; a home sent empty has its record removed. Homes not sent stay as they are. */
export async function saveHomeOwed(event: H3Event, orgId: string, projectId: string, body: { on?: unknown; homes?: unknown }): Promise<{ saved: number }> {
  if (!isUuid(orgId) || !isUuid(projectId)) throw createError({ statusCode: 404, message: "Project not found" });
  if (!homeOwedReady()) refusePast(409, "not_ready", "Recording what homes owe is not switched on yet.");
  const on = String(body.on ?? "");
  const sent = Array.isArray(body.homes) ? (body.homes as any[]) : [];
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canLabel", "Recording what homes owe", {
    write: true,
    specs: {
      project: { collection: "hoa_projects", fields: ["id"], filter: { ...org, id: { _eq: projectId } }, limit: 1 },
      units: { collection: "hoa_units", fields: ["id"], filter: org, limit: -1 },
      owed: homeOwedSpec(orgId, projectId),
    },
  });
  if (!read.project?.length) throw createError({ statusCode: 404, message: "Project not found" });
  if (!sent.length) refusePast(400, "nothing", "Enter an amount for at least one home.");

  const units = new Set((read.units ?? []).map((u) => String(u.id)));
  const seen = new Set<string>();
  const homes = sent.map((h) => {
    const unitId = String(h?.unitId ?? "");
    if (!units.has(unitId)) refusePast(404, "no_home", "One of those homes is not in this community.");
    if (seen.has(unitId)) refusePast(400, "twice", "A home was sent twice.");
    seen.add(unitId);
    const owed = centsOrNull(h.owed);
    if (h.owed != null && h.owed !== "" && (owed == null || owed < 0 || owed > MOST)) refusePast(400, "bad_amount", "Enter amounts of zero or more.");
    return { unitId, owed };
  });
  if (homes.some((h) => h.owed != null) && (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)))) refusePast(400, "date_required", "Enter the day these amounts were owed.");

  const before = new Map((read.owed ?? []).map((r) => [String(bankRefId(r.unit)), String(r.id)]));
  const directus = getTypedDirectus();
  for (const h of homes) {
    const id = before.get(h.unitId);
    await guardBank(async () => {
      if (h.owed == null) return id ? directus.request(deleteItem("project_home_owed" as never, id as never)) : null;
      if (id) return directus.request(updateItem("project_home_owed" as never, id as never, { owed: h.owed / 100, owed_on: on, user_updated: viewer.userId } as never));
      return createAs<any>("project_home_owed", { organization: orgId, project: projectId, unit: h.unitId, owed: h.owed / 100, owed_on: on }, viewer.userId, { query: { fields: ["id"] } });
    });
  }
  return { saved: homes.length };
}
