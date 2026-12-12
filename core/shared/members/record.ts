// A member's record as the phone shows it (docs/plan-ux-rollout.md W8.3):
// shaped once on the server from the rows its route read, so the panel and its
// test read the same thing. Pure.

import { isCurrentBoardTerm } from "#core/shared/roles/role-context";

export interface MemberRecordUnit {
  /** The link's id. */
  id: string;
  unitId: string;
  number: string;
  primary: boolean;
}

export interface MemberRecordRequest {
  id: string;
  title: string;
  type: string | null;
  status: string | null;
  date_created: string | null;
}

export interface MemberRecord {
  id: string;
  name: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: string | null;
  role: string | null;
  residency: string | null;
  userId: string | null;
  units: MemberRecordUnit[];
  /** What they owe on open charges, in dollars. */
  balance: number;
  /** Board terms, newest first; `current` when in office today. */
  terms: Array<Record<string, any> & { current: boolean }>;
  /** Open requests they sent or that name their units, newest first. */
  requests: MemberRecordRequest[];
}

const money = (v: unknown) => {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
};

export function memberRecordFrom(
  rows: { member: Record<string, any>; terms: readonly any[]; charges: readonly any[]; requests: readonly any[] },
  residency: string | null | undefined,
  today = new Date().toLocaleDateString("en-CA"),
): MemberRecord {
  const m = rows.member;
  const units = ((m.units ?? []) as any[])
    .filter((l) => l?.unit_id?.id)
    .map((l) => ({ id: String(l.id), unitId: String(l.unit_id.id), number: String(l.unit_id.unit_number ?? ""), primary: !!l.is_primary_unit }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.number.localeCompare(b.number, "en", { numeric: true }));
  const balance = Math.round(rows.charges.reduce((s, c) => s + money(c?.amount_remaining), 0) * 100) / 100;
  return {
    id: String(m.id),
    name: [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "Member",
    first_name: m.first_name ?? null,
    last_name: m.last_name ?? null,
    email: m.email || null,
    phone: m.phone || null,
    company: m.company || null,
    status: m.status ?? null,
    role: m.role ?? null,
    residency: residency ?? null,
    userId: typeof m.user === "string" ? m.user : (m.user?.id ?? null),
    units,
    balance,
    terms: rows.terms.map((t) => ({ ...t, current: isCurrentBoardTerm(t, today) })),
    requests: rows.requests.map((r) => ({
      id: String(r.id),
      title: r.title || "Request",
      type: r.type ?? null,
      status: r.status ?? null,
      date_created: r.date_created ?? null,
    })),
  };
}
