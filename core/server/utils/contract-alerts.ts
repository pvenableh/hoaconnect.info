/**
 * Contracts about to renew or end, and who is told (docs/spec-contract-alerts.md).
 *
 * Admins and current board seats can open the vendor page, so they are told
 * everything. Property managers, people on the contract's project and the person
 * named on it are told only the vendor's name. Anyone whose membership here is
 * no longer active is told nothing, whatever still names them.
 */
import type { H3Event } from "h3";
import { fromAbsolute, toCalendarDate } from "@internationalized/date";
import { liveFieldsOf, readItemsBatch } from "#core/server/utils/directus-graphql";
import type { ContractInput } from "#core/shared/reminders/rules";
import { isCurrentBoardTerm } from "#core/shared/roles/role-context";
import { orgTimeZone } from "#core/shared/org-timezone";
import { contractLine, contractState, isHandledAs, isRenewal, type ContractStage, type ContractTerms } from "#core/shared/vendors/contract-alerts";

export const CONTRACT_FIELDS = ["renewal", "renews_months", "notice_by_days", "notice_from_days", "handled_term", "handled_as", "also_tell"];

/** Has `pnpm add:contract-alerts` run (and the layout been recorded)? */
export const contractAlertsReady = (): boolean => liveFieldsOf("vendor_records", CONTRACT_FIELDS).length === CONTRACT_FIELDS.length;

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? idOf((v as { id?: unknown }).id) : String(v));
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** Contracts that went ahead, with an end date, at a vendor the community works with. */
const watched = (orgId: string) => ({
  organization: { _eq: orgId },
  kind: { _eq: "contract" },
  outcome: { _eq: "accepted" },
  ends_on: { _nnull: true },
  vendor: { status: { _eq: "active" } },
});
const WATCHED_FIELDS = ["id", "title", "ends_on", ...CONTRACT_FIELDS, "vendor.id", "vendor.company", "vendor.name", "vendor.status"];

export const termsOf = (r: any): ContractTerms => ({
  endsOn: day(r.ends_on),
  renewal: isRenewal(r.renewal) ? r.renewal : "unknown",
  renewsMonths: r.renews_months ?? null,
  noticeByDays: r.notice_by_days ?? null,
  noticeFromDays: r.notice_from_days ?? null,
  handledTerm: day(r.handled_term),
  handledAs: isHandledAs(r.handled_as) ? r.handled_as : null,
});
const nameOf = (v: any): string => String(v?.company || v?.name || "A vendor");

/** Members with a login, by name, for the "Also tell" choice. */
export const contractMembers = (rows: readonly any[]): Array<{ id: string; name: string }> =>
  rows.flatMap((m) => {
    const id = idOf(m.user);
    return id ? [{ id, name: [m.first_name, m.last_name].filter(Boolean).join(" ") || "A member" }] : [];
  });

/** The community's calendar day. */
export async function orgToday(orgId: string): Promise<{ today: string }> {
  const { org } = (await readItemsBatch({ org: { collection: "hoa_organizations", fields: ["id", ...liveFieldsOf("hoa_organizations", ["timezone"])], filter: { id: { _eq: orgId } }, limit: 1 } })) as Record<string, any[]>;
  return { today: toCalendarDate(fromAbsolute(Date.now(), orgTimeZone(org?.[0]))).toString() };
}

// ── The reminder run ────────────────────────────────────────────────────────

type Read = <T = any>(collection: string, query: Record<string, unknown>) => Promise<T[]>;

/** The watched contracts with who each is told to. Nothing while the community has vendors off. */
export async function readContracts(read: Read, orgId: string, asOf: Date): Promise<ContractInput[]> {
  const rows = await read("vendor_records", {
    filter: watched(orgId),
    fields: [...WATCHED_FIELDS, "project.assigned_to.directus_users_id"],
  });
  if (!rows.length) return [];
  const [org] = await read("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: ["id", "modules", "feature_locks"], limit: 1 });
  const { gateOn } = await import("./addons");
  if (!gateOn(org, "vendors")) return [];
  const members = await read("hoa_members", {
    filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _nnull: true } },
    fields: ["user", "role", "board_member_terms.status", "board_member_terms.term_start", "board_member_terms.term_end"],
  });
  const config = useRuntimeConfig().public;
  const today = asOf.toISOString().slice(0, 10);
  const here = new Set<string>();
  const readers = new Set<string>();
  const managers = new Set<string>();
  for (const m of members) {
    const user = idOf(m.user)!;
    const role = idOf(m.role);
    here.add(user);
    if (role && role === config.directusRoleHoaAdmin) readers.add(user);
    if ((m.board_member_terms ?? []).some((t: any) => t && typeof t === "object" && isCurrentBoardTerm(t, today))) readers.add(user);
    if (role && role === config.directusRolePropertyManager) managers.add(user);
  }
  return rows.map((r) => {
    const named = [idOf(r.also_tell), ...((r.project?.assigned_to ?? []) as any[]).map((a) => idOf(a?.directus_users_id))];
    const others = new Set([...managers, ...named.filter((u): u is string => !!u && here.has(u))]);
    return {
      id: String(r.id),
      title: String(r.title || "The contract"),
      vendorId: idOf(r.vendor)!,
      vendor: nameOf(r.vendor),
      ...termsOf(r),
      readerUserIds: [...readers],
      otherUserIds: [...others].filter((u) => !readers.has(u)),
    };
  });
}

// ── Home ────────────────────────────────────────────────────────────────────

export interface ContractDue {
  id: string;
  vendorId: string;
  vendor: string;
  title: string;
  stage: ContractStage;
  /** The date to act by: the last day to give notice, else the day it ends. */
  due: string;
  renews: boolean;
  line: string;
}

/** Contracts someone should decide on now, and the vendors with one ending within 90 days. Admins and board seats. */
export async function contractsDue(event: H3Event, orgId: string): Promise<{ contracts: ContractDue[]; endingVendors: string[] }> {
  await requireMoneyRead(event, orgId);
  await requireModule(event, orgId, "vendors");
  if (!contractAlertsReady()) return { contracts: [], endingVendors: [] };
  const { rows } = (await readItemsBatch({ rows: { collection: "vendor_records", fields: WATCHED_FIELDS, filter: watched(orgId), limit: -1 } })) as Record<string, any[]>;
  if (!rows?.length) return { contracts: [], endingVendors: [] };
  const { today } = await orgToday(orgId);
  const contracts: ContractDue[] = [];
  const ending = new Set<string>();
  for (const r of rows) {
    const terms = termsOf(r);
    const s = contractState(terms, today);
    if (!s) continue;
    const vendorId = idOf(r.vendor)!;
    if (Date.parse(s.termEnds) - Date.parse(today) <= 90 * 86_400_000) ending.add(vendorId);
    if (!s.stage) continue;
    const due = s.stage === "missed" || s.stage === "ends" ? s.termEnds : s.noticeBy!;
    contracts.push({ id: String(r.id), vendorId, vendor: nameOf(r.vendor), title: String(r.title || "Contract"), stage: s.stage, due, renews: s.renews, line: contractLine(s, terms.renewal) });
  }
  return { contracts: contracts.sort((a, b) => a.due.localeCompare(b.due)), endingVendors: [...ending] };
}
