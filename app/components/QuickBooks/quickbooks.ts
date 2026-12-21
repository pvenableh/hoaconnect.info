/**
 * Shapes and small helpers the QuickBooks components share
 * (docs/spec-quickbooks.md §4, §6). The shapes are what the routes under
 * /api/org/quickbooks answer.
 *
 * Before `pnpm create:quickbooks` is applied the routes answer 409
 * `quickbooks_not_available` (404 below the Track level, or to anyone who may
 * not see the connection): `qboOff` names those states so every page says them
 * calmly instead of showing an error.
 */
export { errorOf, fdate } from "~/components/Receivables/receivables";

export interface QboAccess {
  canConnect: boolean;
  canMapFunds: boolean;
  canMatchCustomers: boolean;
  canSync: boolean;
  canReadStatus: boolean;
  canDisconnect?: boolean;
  canChoose?: boolean;
  canMapAccounts?: boolean;
  canSettle?: boolean;
}

/** Present only while this server writes to QuickBooks. */
export interface QboPush {
  bills: "app" | "quickbooks";
  records: "app" | "bookkeeper";
  state: string;
  from: string | null;
  needsYou: number;
  linkedTo: string | null;
}

export interface QboLink {
  id: string;
  companyName: string | null;
  environment: string | null;
  mode: string;
  status: string;
  cutoverDate: string | null;
  connectedAt: string | null;
  lastRunAt: string | null;
  lastError: string | null;
}

export interface QboLastRun {
  at: string | null;
  outcome: string | null;
  counts: Record<string, unknown> | null;
}

export interface QboStatus {
  configured: boolean;
  sampleOffered: boolean;
  link: QboLink | null;
  lastRun: QboLastRun | null;
  unmatched: number;
  unmapped: number;
  access: QboAccess;
  push?: QboPush;
}

export interface QboRun {
  id: string;
  linkId: string | null;
  trigger: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  outcome: string | null;
  calls: number;
  counts: { created: number; updated: number; voided: number; held: number; unmapped: number };
  error: string | null;
}

export interface QboRunsAnswer {
  page: number;
  limit: number;
  hasMore: boolean;
  runs: QboRun[];
}

export interface QboSuggestion {
  unitId: string;
  unitNumber: string;
  memberId: string | null;
  memberName: string | null;
  score: number;
  reason: "unit_number" | "address" | "name" | "none";
}

export interface QboCustomer {
  id: string;
  qboCustomerId: string;
  displayName: string;
  status: "unmatched" | "suggested" | "confirmed" | "ignored" | string;
  unitId: string | null;
  unitNumber: string | null;
  memberId: string | null;
  memberName: string | null;
  needsBackfill: boolean;
  suggestion: QboSuggestion | null;
}

export interface QboUnit {
  id: string;
  unitNumber: string;
  owners: Array<{ memberId: string; name: string }>;
}

export interface QboCustomersAnswer {
  linkId: string;
  frozen: boolean;
  counts: Record<string, number>;
  page: number;
  limit: number;
  hasMore: boolean;
  customers: QboCustomer[];
  units: QboUnit[];
}

export interface QboFundRow {
  id: string;
  qboId: string;
  name: string;
  fundId: string | null;
  fundName: string | null;
  requestType: string | null;
  mapped: boolean;
}

export interface QboFundsAnswer {
  linkId: string;
  frozen: boolean;
  canEdit: boolean;
  classes: QboFundRow[];
  items: QboFundRow[];
  funds: Array<{ id: string; name: string; kind: string }>;
}

const codeOf = (e: unknown): { status: number | null; reason: string | null } => {
  const x = e as { statusCode?: number; status?: number; data?: { reason?: string; data?: { reason?: string } } };
  return { status: x?.statusCode ?? x?.status ?? null, reason: x?.data?.reason ?? x?.data?.data?.reason ?? null };
};

/** The reason code a route answered, if any. */
export const reasonOf = (e: unknown): string | null => codeOf(e).reason;

/**
 * Why the QuickBooks pages have nothing to show, when that is a state and not
 * a failure: `schema` (the records are not applied on this server yet),
 * `level` (below Track, or not for this person: the routes answer 404).
 */
export function qboOff(e: unknown): "schema" | "level" | null {
  const { status, reason } = codeOf(e);
  if (status === 409 && reason === "quickbooks_not_available") return "schema";
  if (status === 404) return "level";
  return null;
}

/** 409 `not_connected`: nothing to list yet, not a failure. */
export const isNotConnected = (e: unknown): boolean => codeOf(e).status === 409 && codeOf(e).reason === "not_connected";

export const OFF_TEXT: Readonly<Record<"schema" | "level", { title: string; body: string }>> = Object.freeze({
  schema: {
    title: "QuickBooks isn't available yet",
    body: "This server hasn't been set up for QuickBooks. Nothing is wrong with your community, and nothing you do here changes it. Check back soon.",
  },
  level: {
    title: "QuickBooks starts at the Track level",
    body: "Switch your finance level to Track under Setup, then Features, to connect QuickBooks.",
  },
});

/** The line under the Connect button when the server has no Intuit keys (503 `not_configured`). */
export const NOT_CONFIGURED_TEXT = "QuickBooks isn't set up on this server yet, so there is no company to sign in to. The sample company still works for trying it out.";

/** What `?error=<reason>` on the return from Intuit means, in our words. Unknown reasons get the last one. */
const ERROR_TEXT: Readonly<Record<string, string>> = Object.freeze({
  access_denied: "QuickBooks wasn't connected: the sign-in was cancelled.",
  forbidden: "Only an admin can connect QuickBooks.",
  missing_code: "QuickBooks didn't send back what we need. Try connecting again.",
  exchange_failed: "QuickBooks wouldn't finish the sign-in. Try connecting again in a minute.",
  company_unreadable: "We signed in but couldn't read the company. Try connecting again in a minute.",
  not_saved: "We couldn't save the connection. Nothing was changed; try again.",
  quickbooks_not_available: "QuickBooks isn't available on this server yet.",
});
export const connectErrorText = (reason: string): string => ERROR_TEXT[reason] ?? "QuickBooks wasn't connected. Try again, and if it keeps happening let us know.";

/** The link's status as a badge. */
export const LINK_STATUS: Readonly<Record<string, { label: string; cls: string }>> = Object.freeze({
  backfilling: { label: "Copying", cls: "bg-warning/15 text-warning" },
  live: { label: "Connected", cls: "bg-success/15 text-success" },
  confirming: { label: "Waiting for you", cls: "bg-warning/15 text-warning" },
  failing: { label: "Needs attention", cls: "bg-warning/15 text-warning" },
  frozen: { label: "Disconnected", cls: "t-bg-subtle t-text-muted" },
});

export const OUTCOME: Readonly<Record<string, { label: string; cls: string }>> = Object.freeze({
  ok: { label: "Done", cls: "bg-success/15 text-success" },
  partial: { label: "Partly done", cls: "bg-warning/15 text-warning" },
  rate_limited: { label: "Paused by QuickBooks", cls: "bg-warning/15 text-warning" },
  failed: { label: "Failed", cls: "bg-destructive/15 text-destructive" },
});

export const TRIGGER_LABEL: Readonly<Record<string, string>> = Object.freeze({
  connect: "Connect",
  cron: "Scheduled",
  webhook: "QuickBooks change",
  manual: "Sync now",
  transition: "Hand-off",
});
export const triggerLabel = (t: string | null): string => (t ? (TRIGGER_LABEL[t] ?? t) : "Sync");

/** An item's charge type; empty is "other" (the server stores null). */
export const REQUEST_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Other" },
  { value: "monthly_dues", label: "Monthly dues" },
  { value: "assessment", label: "Assessment" },
  { value: "late_fee", label: "Late fee" },
];

/** Suggestion scores at or above this are offered to "Confirm all strong matches". */
export const STRONG_SCORE = 80;

/** The one-line "what the last pass did" under the status. */
export function runSummary(counts: Record<string, unknown> | null | undefined): string {
  const n = (k: string) => (typeof counts?.[k] === "number" ? (counts![k] as number) : 0);
  const parts: string[] = [];
  if (n("created")) parts.push(`${n("created")} added`);
  if (n("updated")) parts.push(`${n("updated")} updated`);
  if (n("voided")) parts.push(`${n("voided")} cancelled`);
  if (n("held")) parts.push(`${n("held")} waiting on matching`);
  return parts.length ? parts.join(", ") : "Nothing changed";
}

/** "Unit 4B, Pat Lee" for a suggestion or a confirmed match. */
export const matchLabel = (unit: string | null, member: string | null): string => (unit ? `Unit ${unit}${member ? `, ${member}` : ""}` : "Not matched");

/** A timestamp as "Dec 5, 2026, 9:30 AM" in the viewer's zone; "" when absent. */
export function ftime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
