/**
 * Several communities (docs/spec-payment-options.md §7). Pure. A copy takes how
 * a community takes money, never where it goes: the input has no accounts,
 * Zelle details, payment site, note or QuickBooks fields, so it cannot.
 */
import { methodsAfter } from "./change-setup";
import { METHOD_NAMES, PAY_METHODS, SETUP_NAMES, type OfflineRecorder, type PaymentOptions, type PaymentSetup } from "./options";

export interface CopySource {
  setup: PaymentSetup;
  methods: PaymentOptions["methods"];
  feePayer: "owner" | "community" | "owner_card";
  recorder: OfflineRecorder;
}

export interface CopyTarget extends CopySource {
  /** False where the law leaves no card-only fee (Florida). */
  ownerCardOffered: boolean;
  /** The community has chosen its setup, or holds a QuickBooks link. */
  settled: boolean;
  /** What it has filled in already, so the copy does not ask for it again. */
  has?: Partial<Record<"zelle" | "check" | "external" | "online" | "quickbooks", boolean>>;
}

export interface CopyPatch {
  methods: PaymentOptions["methods"];
  convenience_fee_payer: "owner" | "community" | "owner_card";
  offline_recorder: OfflineRecorder;
  payment_setup?: PaymentSetup;
}

export function copySetup(from: CopySource, to: CopyTarget): { patch: CopyPatch; left: string[] } {
  const fee = from.feePayer === "owner_card" && !to.ownerCardOffered ? "owner" : from.feePayer;
  // A community that keeps its own setup takes only what that setup offers.
  const methods = to.settled && to.setup !== from.setup ? methodsAfter(from.setup, to.setup, from.methods) : { ...from.methods };
  const patch: CopyPatch = { methods, convenience_fee_payer: fee, offline_recorder: from.recorder };
  if (!to.settled) patch.payment_setup = from.setup;
  const left: string[] = [];
  const has = to.has ?? {};
  if (patch.methods.zelle && !has.zelle) left.push("Add its Zelle details.");
  if ((patch.methods.check || patch.methods.bill_pay) && !has.check) left.push("Add who checks are written to and where they go.");
  if (patch.methods.external && !has.external) left.push("Add its payment site.");
  if (patch.methods.online && !has.online) left.push("Connect online payments there.");
  if (!has.quickbooks && (patch.methods.quickbooks_link || (patch.payment_setup ?? to.setup).startsWith("quickbooks"))) left.push("Connect its own QuickBooks.");
  return { patch, left };
}

/** Before and after, in words. */
export function copyLines(to: CopyTarget, patch: CopyPatch): Array<{ label: string; before: string; after: string }> {
  const on = (m: PaymentOptions["methods"]) => PAY_METHODS.filter((k) => m[k]).map((k) => METHOD_NAMES[k]).join(", ") || "None";
  const fees = { owner: "The owner pays", community: "The community pays", owner_card: "The owner pays on card only" };
  const books = { app: "Someone here", bookkeeper: "The bookkeeper" };
  return [
    { label: "Setup", before: SETUP_NAMES[to.setup], after: SETUP_NAMES[patch.payment_setup ?? to.setup] },
    { label: "Ways to pay", before: on(to.methods), after: on(patch.methods) },
    { label: "Online fee", before: fees[to.feePayer], after: fees[patch.convenience_fee_payer] },
    { label: "Checks recorded by", before: books[to.recorder], after: books[patch.offline_recorder] },
  ];
}

export const DASH = "—";

export interface CommunityFacts {
  id: string;
  name: string;
  slug: string;
  /** False when the module is off there. */
  payments: boolean;
  access: { read: boolean; match: boolean };
  /** Null without the bank feed. */
  toMatch: number | null;
  notices: { open: number; stale: number };
  transfers: number;
  quickbooks: { status: string | null; lastRunAt: string | null } | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

export function quickbooksWords(q: CommunityFacts["quickbooks"], today: string): string {
  if (!q || q.status === "frozen") return "Not used";
  if (q.status === "failing") return q.lastRunAt ? `Not updating since ${day(q.lastRunAt)}` : "Not updating";
  if (q.status === "backfilling") return "Copying now";
  if (!q.lastRunAt) return "Not updated yet";
  return `Up to date, ${q.lastRunAt.slice(0, 10) === today ? time(q.lastRunAt) : day(q.lastRunAt)}`;
}

/** A column the person can't see, or whose module is off, is a dash, never a number. */
export function communityRow(c: CommunityFacts, today: string) {
  const money = c.payments && c.access.match;
  const n = (v: number) => String(v);
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    toMatch: money && c.toMatch != null ? n(c.toMatch) : DASH,
    notices: money ? (c.notices.stale ? `${c.notices.open}, ${c.notices.stale} waiting over 10 days` : n(c.notices.open)) : DASH,
    transfers: c.payments && c.access.read ? n(c.transfers) : DASH,
    quickbooks: c.payments && c.access.read ? quickbooksWords(c.quickbooks, today) : DASH,
  };
}

export type CommunityRow = ReturnType<typeof communityRow>;
