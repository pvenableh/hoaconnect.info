/**
 * The one builder of "ways to pay" (docs/spec-payment-options.md §3.3): what a
 * household is shown, on the bill page, in an email and on a statement. Money in
 * cents; no Directus, no clock.
 */
import { memoFor, payToOfFund, type PayToAccount } from "./pay-to";
import type { ExternalPayment, PayMethodKey, PaymentOptions, PaymentSetup } from "./options";

export interface WaysCharge {
  id: string;
  title: string;
  cents: number;
  fundId: string | null;
  unit: string | null;
  quickbooksUrl?: string | null;
}

export interface WaysInput {
  options: PaymentOptions;
  setup: PaymentSetup;
  live: readonly PayMethodKey[];
  /** What this household owes now: open, due, not on its way. */
  charges: readonly WaysCharge[];
  funds: ReadonlyArray<{ id: string; name: string; pay_to?: string | null }>;
  payTo: readonly PayToAccount[];
  units: readonly string[];
  /** The link to pay online; null when online is not live. */
  onlineUrl: string | null;
  feeWords: string | null;
  billUrl: string;
  instructions: string | null;
  openNotices: ReadonlyArray<{ payTo: string | null; cents: number }>;
  /** The household owes interest, a late fee or costs and the community is under Florida's order. */
  floridaFeesOwed?: boolean;
}

export interface SendTo {
  method: "zelle" | "check" | "bill_pay";
  address: string | null;
  name: string | null;
  lines: string[];
  memo: string;
  reference: string | null;
  qr: { payToId: string } | null;
}

export interface PayGroup {
  payToId: string;
  label: string;
  cents: number;
  chargeIds: string[];
  sends: SendTo[];
  sentCents: number;
}

export interface WaysToPay {
  groups: PayGroup[];
  online: { cents: number; url: string; feeWords: string | null } | null;
  quickbooks: Array<{ chargeId: string; title: string; cents: number; url: string }>;
  external: ExternalPayment | null;
  other: string | null;
  billUrl: string;
  /** Order to draw the sections in: free ways first. */
  order: Array<"groups" | "online" | "quickbooks" | "external">;
  empty: boolean;
  orderNote: string | null;
  /** Setup D: what the other system said the household owed, and on which day. */
  importedBalance?: { from: string; day: string; cents: number };
}

export const FLORIDA_ORDER_NOTE = "Payments go to interest and fees first, then the oldest dues (Florida law).";

const lines = (v: string | null | undefined): string[] => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

function sendsOf(account: PayToAccount, live: readonly PayMethodKey[], units: readonly string[]): SendTo[] {
  const memo = memoFor(account, units);
  const out: SendTo[] = [];
  if (live.includes("zelle") && account.zelle_address) {
    out.push({
      method: "zelle",
      address: account.zelle_address,
      name: account.zelle_name ?? null,
      lines: [],
      memo,
      reference: null,
      qr: account.zelle_qr ? { payToId: account.id } : null,
    });
  }
  const post = [...lines(account.check_address), ...(account.check_dropbox ? [account.check_dropbox] : [])];
  if (account.check_payee && post.length) {
    if (live.includes("check")) out.push({ method: "check", address: null, name: account.check_payee, lines: post, memo, reference: null, qr: null });
    if (live.includes("bill_pay")) {
      out.push({ method: "bill_pay", address: null, name: account.check_payee, lines: lines(account.check_address), memo, reference: account.bill_pay_reference ?? null, qr: null });
    }
  }
  return out;
}

const join = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? ""));

export function waysToPay(input: WaysInput): WaysToPay {
  const owed = input.charges.filter((c) => c.cents > 0);
  const total = owed.reduce((s, c) => s + c.cents, 0);
  const other = input.instructions?.trim() || null;
  const external = input.live.includes("external") ? input.options.external : null;
  const base = { billUrl: input.billUrl, orderNote: null };
  const nothing: WaysToPay = { ...base, groups: [], online: null, quickbooks: [], external: null, other: null, order: [], empty: true };

  // Another system bills: only its details, whatever our own books say.
  if (input.setup === "other_system") {
    if (!external && !other) return nothing;
    return { ...base, groups: [], online: null, quickbooks: [], external, other, order: external ? ["external"] : [], empty: false };
  }
  if (total <= 0) return nothing;

  const fundsById = new Map(input.funds.map((f) => [f.id, f]));
  const fundAt = (id: string | null) => input.funds.findIndex((f) => f.id === id);
  const grouped = new Map<string, { account: PayToAccount; charges: WaysCharge[] }>();
  for (const c of owed) {
    const account = payToOfFund(c.fundId ? fundsById.get(c.fundId) : null, input.payTo);
    if (!account) continue;
    const g = grouped.get(account.id) ?? { account, charges: [] };
    g.charges.push(c);
    grouped.set(account.id, g);
  }
  const rank = (g: { account: PayToAccount; charges: WaysCharge[] }) =>
    g.account.is_default ? -1 : Math.min(...g.charges.map((c) => (fundAt(c.fundId) < 0 ? input.funds.length : fundAt(c.fundId))));
  const sorted = [...grouped.values()].sort((a, b) => rank(a) - rank(b));
  const groups: PayGroup[] = sorted.map((g) => {
    const units = g.charges.map((c) => c.unit).filter((u): u is string => !!u);
    const names = [...new Set(g.charges.map((c) => (c.fundId ? fundsById.get(c.fundId)?.name : null) || "Dues"))];
    return {
      payToId: g.account.id,
      label: sorted.length === 1 ? "Send to" : join(names),
      cents: g.charges.reduce((s, c) => s + c.cents, 0),
      chargeIds: g.charges.map((c) => c.id),
      sends: sendsOf(g.account, input.live, units.length ? [...new Set(units)] : input.units),
      sentCents: 0,
    };
  });
  // A notice with no account named counts against the first group.
  for (const n of input.openNotices) {
    const g = groups.find((x) => x.payToId === n.payTo) ?? (n.payTo ? undefined : groups[0]);
    if (g) g.sentCents += n.cents;
  }

  const online = input.live.includes("online") && input.onlineUrl ? { cents: total, url: input.onlineUrl, feeWords: input.feeWords } : null;
  const quickbooks = input.live.includes("quickbooks_link")
    ? owed.filter((c) => c.quickbooksUrl).map((c) => ({ chargeId: c.id, title: c.title, cents: c.cents, url: c.quickbooksUrl! }))
    : [];
  const order: WaysToPay["order"] = [];
  if (groups.some((g) => g.sends.length)) order.push("groups");
  if (online) order.push("online");
  if (quickbooks.length) order.push("quickbooks");
  if (external) order.push("external");

  return {
    billUrl: input.billUrl,
    orderNote: input.floridaFeesOwed ? FLORIDA_ORDER_NOTE : null,
    groups: groups.filter((g) => g.sends.length),
    online,
    quickbooks,
    external,
    other,
    order,
    empty: false,
  };
}

export const dollars = (cents: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

/** "Zelle to dues@example.org (Lenox Plaza Association), memo “Unit 4B”". */
export function sendWords(send: SendTo): string {
  const memo = send.memo ? `, memo “${send.memo}”` : "";
  if (send.method === "zelle") return `Zelle to ${send.address}${send.name ? ` (${send.name})` : ""}${memo}`;
  const where = send.lines.join(", ");
  if (send.method === "check") return `Check to ${send.name}: ${where}${memo}`;
  const reference = send.reference ? `, account reference “${send.reference}”` : "";
  return `Bank bill pay to ${send.name}: ${where}${reference}${memo}`;
}

/** Plain lines, the same words for the email's text part and the PDF. */
export function waysLines(ways: WaysToPay): string[] {
  if (ways.empty) return [];
  const out: string[] = [];
  for (const section of ways.order) {
    if (section === "groups") {
      for (const g of ways.groups) {
        out.push(`${g.label === "Send to" ? "Send" : g.label} ${dollars(g.cents)}:`);
        for (const s of g.sends) out.push(`  ${sendWords(s)}`);
      }
    } else if (section === "online" && ways.online) {
      out.push(`Online: ${ways.online.url}${ways.online.feeWords ? ` (${ways.online.feeWords})` : ""}`);
    } else if (section === "quickbooks") {
      for (const q of ways.quickbooks) out.push(`${q.title} ${dollars(q.cents)}: ${q.url}`);
    } else if (section === "external" && ways.external) {
      out.push([ways.external.label, ways.external.url].filter(Boolean).join(": "));
      if (ways.external.instructions) out.push(ways.external.instructions);
    }
  }
  if (ways.other) out.push(ways.other);
  if (ways.orderNote) out.push(ways.orderNote);
  return out;
}
