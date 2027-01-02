/**
 * A vendor's people, papers and payments (docs/spec-vendor-history.md). Pure.
 *
 * A vendor may be on file without ever being hired: who the board called, what
 * they quoted and what was decided stays for the next board to look up.
 */

import type { HandledAs, Renewal } from "./contract-alerts";

/** `hoa_vendors.status` for a vendor on file and never hired: in no picker, in no member list. */
export const REFERENCE = "reference";

/** The filter for the vendors the community works with. */
export const NOT_REFERENCE = { _or: [{ status: { _null: true } }, { status: { _neq: REFERENCE } }] };

export const RECORD_KINDS = ["proposal", "contract", "amendment", "invoice", "license", "insurance", "other"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const RECORD_KIND_LABELS: Record<RecordKind, string> = {
  proposal: "Proposal", contract: "Contract", amendment: "Change to a contract", invoice: "Invoice or statement", license: "License", insurance: "Insurance", other: "Other document",
};

export const RECORD_OUTCOMES = ["unknown", "open", "accepted", "declined"] as const;
export type RecordOutcome = (typeof RECORD_OUTCOMES)[number];
export const RECORD_OUTCOME_LABELS: Record<RecordOutcome, string> = {
  unknown: "Not known", open: "Still deciding", accepted: "Went ahead", declined: "Did not go ahead",
};
/** Only an offer or an agreement has an outcome. */
export const hasOutcome = (kind: RecordKind): boolean => kind === "proposal" || kind === "contract" || kind === "amendment";

export const AMOUNT_PER = ["once", "month", "quarter", "year"] as const;
export type AmountPer = (typeof AMOUNT_PER)[number];
export const AMOUNT_PER_LABELS: Record<AmountPer, string> = { once: "In total", month: "A month", quarter: "A quarter", year: "A year" };

const isIn = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
export const isRecordKind = (v: unknown): v is RecordKind => isIn(RECORD_KINDS, v);
export const isOutcome = (v: unknown): v is RecordOutcome => isIn(RECORD_OUTCOMES, v);
export const isAmountPer = (v: unknown): v is AmountPer => isIn(AMOUNT_PER, v);

export interface VendorContact {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  note: string | null;
}

export interface VendorRecord {
  id: string;
  kind: RecordKind;
  title: string;
  outcome: RecordOutcome;
  amount: number | null;
  amountPer: AmountPer;
  datedOn: string | null;
  startsOn: string | null;
  endsOn: string | null;
  summary: string | null;
  file: { name: string } | null;
  project: { id: string; title: string } | null;
  /** A contract's renewal and notice days, and what was decided (contract-alerts.ts). */
  renewal: Renewal;
  renewsMonths: number | null;
  noticeByDays: number | null;
  noticeFromDays: number | null;
  handledTerm: string | null;
  handledAs: HandledAs | null;
  /** Someone else to tell about it (a user id). */
  alsoTell: string | null;
  /** Ids of the payments connected to it (`VendorPayment.id`). */
  payments: string[];
}

/** A proposal or contract as its project shows it. */
export interface ProjectRecord extends VendorRecord {
  vendor: { id: string; label: string };
  fileSize: number | null;
}

export interface VendorPayment {
  /** `row:<id>` for a past bank row, `expense:<id>` for an expense. */
  id: string;
  date: string;
  /** Above zero when it was paid to them, below when it came from them. */
  amount: number;
  name: string;
  files: Array<{ id: string; label: string }>;
}

export type Standing = "hired" | "quoted" | "contact";
export const STANDING_LABELS: Record<Standing, string> = { hired: "Hired", quoted: "Quoted, not hired", contact: "Never hired" };

/** Where a vendor stands. A payment or an accepted agreement is being hired, whatever the status says. */
export function standingOf(v: { status?: string | null; paid?: boolean; records?: ReadonlyArray<{ kind: string; outcome: string }> }): Standing {
  const records = v.records ?? [];
  if (v.status !== REFERENCE || v.paid || records.some((r) => r.outcome === "accepted")) return "hired";
  return records.some((r) => r.kind === "proposal") ? "quoted" : "contact";
}

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
/** "$150 a month", "$900", or null with no price on it. */
export const priceOf = (r: Pick<VendorRecord, "amount" | "amountPer">): string | null =>
  r.amount == null ? null : `${money(r.amount)}${r.amountPer === "once" ? "" : ` ${AMOUNT_PER_LABELS[r.amountPer].toLowerCase()}`}`;

/** The dot beside each outcome. */
export const OUTCOME_TONES = { unknown: "neutral", open: "info", accepted: "good", declined: "neutral" } as const;

const cents = (n: number) => Math.round(n * 100);
/** Paid to them and received from them, in dollars. */
export function totalsOf(payments: readonly Pick<VendorPayment, "amount">[]): { paid: number; received: number } {
  let paid = 0;
  let received = 0;
  for (const p of payments) {
    if (p.amount >= 0) paid += cents(p.amount);
    else received -= cents(p.amount);
  }
  return { paid: paid / 100, received: received / 100 };
}

/** What a vendor is found by: its names, its work, who suggested it and its people. */
export function vendorMatches(v: { company?: string | null; name?: string | null; services?: string | null; category?: string | null; referred_by?: string | null; people?: readonly string[] }, typed: string): boolean {
  const q = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!q.length) return true;
  const text = [v.company, v.name, v.services, v.category?.replace(/_/g, " "), v.referred_by, ...(v.people ?? [])].filter(Boolean).join(" ").toLowerCase();
  return q.every((w) => text.includes(w));
}
