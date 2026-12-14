/**
 * "New bill" notices for charges just posted (docs/spec-payments-owner.md
 * §6.3, D-13): one per bill (member, unit, due day) per posting run, late fees
 * included. Pure, whole cents: the billing worker and the app's charge routes
 * both word them here, then each sends its own way and stamps the charges with
 * `metadata.posted_notice_at`, so nothing is told twice.
 *
 * A balance brought forward is not a new bill: it says so, with its reason
 * (docs/spec-payments-desk.md §21.5).
 *
 * Never told: a draft, a QuickBooks copy, a charge already paid or already
 * told, one posted paid by pay ahead (`metadata.paid_ahead`, D-95), and a run
 * that posts only interest (D-65).
 */
import { chargeKindOf } from "../funds/allocate";
import { billTitle, type BillCharge } from "./bills";

export interface PostedCharge {
  id: string;
  member?: unknown;
  unit?: unknown;
  title?: string | null;
  /** The reason, on a balance brought forward. */
  description?: string | null;
  request_type?: string | null;
  amount?: number | string | null;
  amount_remaining?: number | string | null;
  due_date?: string | null;
  fund?: unknown;
  status?: string | null;
  source?: string | null;
  /** The charge a late fee or interest was added to. */
  source_id?: string | null;
  metadata?: unknown;
  /** Held credit this run applied to it (the billing worker; PB.A's paid-ahead credits among them). */
  credit_cents?: number | null;
}

/** A saved method autopay runs with. */
export interface PostedAutopay {
  autopay_scope?: string | null;
  autopay_ceiling?: number | string | null;
}

export interface PostedMember {
  id: string;
  /** The member's active autopay method, when they have one. */
  autopay?: PostedAutopay | null;
}

export interface PostedNotice {
  /** `memberId|unitId|dueDate`. */
  key: string;
  memberId: string;
  chargeIds: string[];
  /** Left to pay: the bill less any credit applied to it. */
  totalCents: number;
  /** The bill before credit. */
  billCents: number;
  /** Held credit applied to it this run. */
  coveredCents: number;
  /** "December dues" */
  title: string;
  dueDate: string | null;
  /** "New bill: December dues, $400.00 due Dec 1"; with credit, the bill's whole amount. */
  subject: string;
  lines: Array<{ label: string; amountCents: number }>;
  /** "Operating $320.00, Reserve savings $80.00" */
  lineText: string;
  /** The bell and email body: lines, due date, autopay. */
  message: string;
  autopayNote: string | null;
  cta: { label: string; path: string };
}

export const usdCents = (cents: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

/** "Dec 1" this year, "Dec 1, 2027" otherwise. */
export function noticeDay(day: string, today: string): string {
  const d = day.slice(0, 10);
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const }),
    timeZone: "UTC",
  });
}

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v) || null;
const metaOf = (v: unknown): Record<string, unknown> => {
  if (v && typeof v === "object") return v as Record<string, unknown>;
  if (typeof v !== "string") return {};
  try {
    const o = JSON.parse(v);
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
};
const remainingCents = (c: PostedCharge) => Math.round(Number(c.amount_remaining ?? c.amount ?? 0) * 100);
const OPEN = new Set(["active", "overdue", "partially_paid"]);

/** May this charge be told about at all? */
export function postedNoticeDue(c: PostedCharge): boolean {
  const meta = metaOf(c.metadata);
  return (
    OPEN.has(String(c.status ?? "active")) &&
    c.source !== "quickbooks" &&
    // A plan's installments are announced by its approval, with every date (7.1b).
    c.source !== "plan" &&
    !meta.paid_ahead &&
    !meta.posted_notice_at &&
    remainingCents(c) > 0
  );
}

/** Will autopay take this bill on its due day? Says nothing when it may not. */
function autopayTakes(method: PostedAutopay | null | undefined, charges: PostedCharge[], totalCents: number, due: string | null, today: string): boolean {
  if (!method || !due || due < today) return false;
  if (method.autopay_scope !== "all" && !charges.every((c) => c.request_type === "monthly_dues" || c.request_type === "late_fee")) return false;
  const ceiling = Math.round(Number(method.autopay_ceiling ?? 0) * 100);
  return !(ceiling > 0 && totalCents > ceiling);
}

interface Group {
  memberId: string;
  unitId: string | null;
  dueDate: string | null;
  charges: PostedCharge[];
}

export function chargePostedNotices(
  charges: PostedCharge[],
  members: PostedMember[],
  today: string,
  fundNames: Record<string, string> = {},
): PostedNotice[] {
  const known = new Map(members.map((m) => [m.id, m]));
  const open = charges.filter((c) => postedNoticeDue(c) && known.has(idOf(c.member) ?? ""));
  const isInterest = (c: PostedCharge) => chargeKindOf(c.request_type) === "interest";

  const groups = new Map<string, Group>();
  const placed = new Map<string, Group>();
  const put = (c: PostedCharge) => {
    const memberId = idOf(c.member)!;
    const unitId = idOf(c.unit);
    const dueDate = c.due_date ? c.due_date.slice(0, 10) : null;
    const key = `${memberId}|${unitId ?? "-"}|${dueDate ?? `-${c.id}`}`;
    const g = groups.get(key) ?? { memberId, unitId, dueDate, charges: [] };
    g.charges.push(c);
    groups.set(key, g);
    placed.set(c.id, g);
  };
  for (const c of open) if (!isInterest(c)) put(c);
  // Interest joins the bill of what it is on, else the household's first bill in
  // this run; with no other bill it says nothing.
  for (const c of open.filter(isInterest)) {
    const g =
      placed.get(String(c.source_id ?? "")) ??
      [...groups.values()].find((x) => x.memberId === idOf(c.member) && x.unitId === idOf(c.unit));
    g?.charges.push(c);
  }

  return [...groups.entries()].map(([key, g]) => {
    const title = billTitle(
      g.charges.map(
        (c) =>
          ({ id: c.id, title: c.title || "Charge", requestType: c.request_type ?? null, parentId: c.source_id ?? null }) as BillCharge,
      ),
      g.dueDate,
    );
    const covered = (c: PostedCharge) => Math.max(0, Math.round(Number(c.credit_cents ?? 0)));
    // A bill credit partly covered reads at its whole amount, then the credit and what is left (PB.A).
    const lines = g.charges.map((c) => ({
      label: c.request_type === "monthly_dues" ? fundNames[idOf(c.fund) ?? ""] || c.title || "Dues" : c.title || "Charge",
      amountCents: remainingCents(c) + covered(c),
    }));
    const coveredCents = g.charges.reduce((s, c) => s + covered(c), 0);
    const billCents = lines.reduce((s, l) => s + l.amountCents, 0);
    const totalCents = billCents - coveredCents;
    const lineText = lines.map((l) => `${l.label} ${usdCents(l.amountCents)}`).join(", ");
    const creditText = coveredCents > 0 ? `Covered by your credit: ${usdCents(coveredCents)}. Left to pay: ${usdCents(totalCents)}.` : null;
    const day = g.dueDate ? noticeDay(g.dueDate, today) : null;
    const autopayNote = day && autopayTakes(known.get(g.memberId)!.autopay, g.charges, totalCents, g.dueDate, today) ? `Autopay will pay this on ${day}.` : null;
    // The reason reads on from the colon; "CPA" and the like keep their capitals.
    const forward = g.charges.every((c) => c.request_type === "balance_forward")
      ? `A balance brought forward of ${usdCents(billCents)} was added to your account`
      : null;
    const reason = forward ? (g.charges.find((c) => c.description?.trim())?.description?.trim() ?? "").replace(/[.\s]+$/, "").replace(/^[A-Z](?=[a-z])/, (l) => l.toLowerCase()) : "";
    const message = forward
      ? [`${forward}${reason ? `: ${reason}` : ""}.`, creditText ?? "", autopayNote ?? ""]
      : [`${lineText}.`, creditText ?? "", day ? `Due ${day}.` : "", autopayNote ?? ""];
    return {
      key,
      memberId: g.memberId,
      chargeIds: g.charges.map((c) => c.id),
      totalCents,
      billCents,
      coveredCents,
      title,
      dueDate: g.dueDate,
      subject: forward ?? `New bill: ${title}, ${usdCents(billCents)}${day ? ` due ${day}` : ""}`,
      lines,
      lineText,
      message: message.filter(Boolean).join(" "),
      autopayNote,
      cta: { label: `Pay ${usdCents(totalCents)}`, path: "/payments" },
    };
  });
}

// ---------------------------------------------------------------------------
// The receipt's lines: what a payment covered, one line per bill
// ---------------------------------------------------------------------------

export interface PaidLine {
  chargeId: string | null;
  fundId?: string | null;
  amountCents: number;
}

/** "December dues: $400.00 (Operating $320.00, Reserve savings $80.00)", then credit held. */
export function receiptBillLines(lines: PaidLine[], charges: PostedCharge[], fundNames: Record<string, string> = {}): string[] {
  const byId = new Map(charges.map((c) => [c.id, c]));
  const bills = new Map<string, { charges: PostedCharge[]; paid: Array<{ label: string; cents: number }> }>();
  let creditCents = 0;
  for (const l of lines) {
    const c = l.chargeId ? byId.get(l.chargeId) : undefined;
    if (!c) {
      creditCents += l.amountCents;
      continue;
    }
    const key = `${idOf(c.unit) ?? "-"}|${c.due_date?.slice(0, 10) ?? c.id}`;
    const b = bills.get(key) ?? { charges: [], paid: [] };
    b.charges.push(c);
    b.paid.push({ label: fundNames[l.fundId ?? idOf(c.fund) ?? ""] || c.title || "Charge", cents: l.amountCents });
    bills.set(key, b);
  }
  const out = [...bills.values()].map((b) => {
    const title = billTitle(
      b.charges.map(
        (c) => ({ id: c.id, title: c.title || "Charge", requestType: c.request_type ?? null, parentId: c.source_id ?? null }) as BillCharge,
      ),
      b.charges[0]?.due_date?.slice(0, 10) ?? null,
    );
    const total = b.paid.reduce((s, p) => s + p.cents, 0);
    const split = b.paid.map((p) => `${p.label} ${usdCents(p.cents)}`).join(", ");
    return `${title}: ${usdCents(total)} (${split})`;
  });
  if (creditCents > 0) out.push(`Credit on your account: ${usdCents(creditCents)}`);
  return out;
}
