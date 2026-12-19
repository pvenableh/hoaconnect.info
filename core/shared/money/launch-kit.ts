/**
 * The launch kit (package 5.3a, docs/spec-payments-onboarding.md §4): who gets
 * a letter, what it says they owe, and what the board should check first.
 * Pure, in whole cents; the reads are in core/server/utils/launch-kit.ts.
 *
 * A household is the billed member (pay-link §2.1): each home's paying owner on
 * the kit's day (`paidAheadHomes`), grouped by member, so a two-home owner gets
 * one letter. Every current owner of those homes is named; tenants get nothing.
 *
 * Posted charges are priced as the pay quote prices them (held credit covers
 * first, `creditCoverage`; a charge with a payment on its way is not asked
 * again). The first dues bill, when no charge for it exists yet, is what the
 * billing worker will make (`planDuesRun` under the worker's own keys).
 */
import { creditCoverage, chargeKindOf, chargePartOf, ORDER_RULES, type ApplyOrder } from "../funds/allocate";
import { chargesOnTheirWay } from "../billing/pending-payments";
import { billableLinksOf, firstRunDay, planDuesRun, shiftDay, unitFactsOf, type DuesPlan } from "../billing/dues-plan";
import { cadenceOf, existingScheduleKeys, installmentPart, splitsByOwner } from "../billing/engine";
import { bankFeeRise, feeWaived } from "../billing/quote";
import type { FeeSettings } from "../billing/fee-settings";
import { featureOn } from "../finance/levels";
import { formatCalendarDay } from "../calendar-day";
import { isCurrentLink } from "../members/residency";
import { paidAheadHomes } from "./paid-ahead";
import { usd } from "./owner-balance";

// ── The board's words ──────────────────────────────────────────────────────

export const INTRO_MAX = 1200;
export const SUBJECT_MAX = 150;
export const SIGN_OFF_MAX = 80;
export const DEFAULT_SIGN_OFF = "The Board of Directors";
/** "To pay now" covers what is due within this many days of the kit (N3). */
export const PAY_NOW_DAYS = 30;
/** A link that stops working sooner than this is named in the checks (§4.5). */
export const LINK_MIN_DAYS = 45;

export const longDate = (day: string): string => formatCalendarDay(day, { month: "long", day: "numeric", year: "numeric" });
export const shortDate = (day: string): string => formatCalendarDay(day, { month: "short", day: "numeric", year: "numeric" });
const monthDay = (day: string): string => formatCalendarDay(day, { month: "short", day: "numeric" });

export function defaultSubject(community: string, firstDue: string | null): string {
  const from = firstDue ? ` from ${formatCalendarDay(firstDue, { month: "long" })}` : "";
  return `How to pay your dues to ${community}${from}`;
}

export function defaultIntro(firstDue: string | null): string {
  const from = firstDue ? `Starting ${longDate(firstDue)}, the association` : "The association now";
  return `${from} collects dues and assessments through HOA Connect. You can pay from this letter in about a minute: scan the code or type the short link, and pay by bank transfer or card. Each payment shows exactly where your money goes: operating costs, reserves and assessments.`;
}

/** "pay by bank ($3.00, up to $5.00 on payments over $372) or card (3%)"; a community paying the fee says so. */
export function feeWords(fee: FeeSettings, state: string | null): string {
  const rise = bankFeeRise(fee);
  const upTo = rise ? `, up to ${usd(rise.upToCents)} on payments over $${Math.floor(rise.fromCents / 100)}` : "";
  const bank = feeWaived(fee, state, "us_bank_account") ? null : `${usd(fee.bankFlatCents)}${upTo}`;
  const card = feeWaived(fee, state, "card") ? null : `${fee.cardPercentBps / 100}%`;
  if (!bank && !card) return "pay by bank transfer or card. No fee";
  return `pay by bank (${bank ?? "no fee"}) or card (${card ?? "no fee"})`;
}

// ── Inputs ─────────────────────────────────────────────────────────────────

export interface Address {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

export interface LaunchMember {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  user?: { id?: string; email?: string | null } | string | null;
  status?: string | null;
  mailing_address?: Address | null;
}

export interface LaunchInput {
  orgId: string;
  /** The community's own "today" (`localIsoDate`). */
  today: string;
  community: Address;
  members: readonly LaunchMember[];
  units: ReadonlyArray<{ id: string; unit_number?: string | null; status?: string | null; dues_rate?: unknown; voting_weight?: unknown; address?: Address | null }>;
  /** `hoa_member_units` rows of the community. */
  links: ReadonlyArray<any>;
  /** Every open charge (`active`, `overdue`, `partially_paid`). */
  charges: ReadonlyArray<any>;
  /** Each member's unapplied credit, in cents (`unappliedCredit`). */
  credit: ReadonlyMap<string, number>;
  /** Pending payments. */
  pending: ReadonlyArray<any>;
  order: ApplyOrder;
  schedules: ReadonlyArray<any>;
  /** Schedule charges not canceled: what the worker must not make again. */
  scheduleCharges: ReadonlyArray<any>;
  funds: ReadonlyArray<any>;
  modules: unknown;
}

// ── Shapes ─────────────────────────────────────────────────────────────────

export interface LaunchLine {
  chargeId: string;
  label: string;
  cents: number;
  dueDate: string | null;
}

export interface FirstBill {
  label: string;
  cents: number;
  dueDate: string;
  /** Set when no charge exists yet: the day the worker posts it. */
  postsOn: string | null;
  /** The posted charges it is made of (empty while it is only planned). */
  chargeIds: string[];
}

export interface LaunchUnit {
  unitId: string;
  label: string;
  /** Due today or earlier. */
  owed: LaunchLine[];
  /** Posted, due later, and not the first dues bill. */
  later: LaunchLine[];
  firstBill: FirstBill | null;
  /** "Your dues: $1,600.00 a quarter, billed monthly: …" */
  duesWords: string | null;
}

export interface LaunchRecipient {
  memberId: string;
  name: string;
  email: string;
}

export interface LaunchHousehold {
  memberId: string;
  /** "Ana Ruiz and Luis Ruiz". */
  names: string;
  /** "Ana and Luis". */
  greeting: string;
  address: string[];
  addressSource: "mailing" | "unit" | "community";
  units: LaunchUnit[];
  owedTodayCents: number;
  onItsWayCents: number;
  creditCents: number;
  /** Due within 30 days: owed today, later lines and the first bill. */
  toPayNowCents: number;
  /** The posted charges inside `toPayNowCents`, for the quote. */
  payNowChargeIds: string[];
  recipients: LaunchRecipient[];
  letterOnly: boolean;
}

export interface LaunchPlan {
  households: LaunchHousehold[];
  /** Homes nobody owns on the day. */
  noOwnerUnits: string[];
  totalCents: number;
  lettersOnly: number;
  firstDue: string | null;
  /** Dues could not be worked out (a home is missing its percentage interest). */
  duesRefused: boolean;
}

// ── Helpers ────────────────────────────────────────────────────────────────

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const centsOf = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const unitName = (n: unknown): string => {
  const s = String(n ?? "").trim();
  return s ? `Unit ${s}` : "Home";
};
const fullName = (m: LaunchMember | undefined): string => [m?.first_name, m?.last_name].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
const emailOf = (m: LaunchMember | undefined): string =>
  String(m?.email || (m?.user && typeof m.user === "object" ? m.user.email : "") || "").trim().toLowerCase();

export const joinNames = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export function addressLines(a: Address | null | undefined, extra?: string | null): string[] {
  const first = String(a?.line1 ?? "").trim();
  if (!first) return [];
  const street = [first, String(a?.line2 ?? "").trim(), String(extra ?? "").trim()].filter(Boolean).join(", ");
  const place = [String(a?.city ?? "").trim(), [a?.state, a?.zip].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return place ? [street, place] : [street];
}

// ── The plan ───────────────────────────────────────────────────────────────

export function planLaunch(input: LaunchInput): LaunchPlan {
  const { today, orgId } = input;
  const members = new Map(input.members.map((m) => [String(m.id), m]));
  const units = input.units.filter((u) => (u.status ?? "active") === "active");
  const unitById = new Map(units.map((u) => [String(u.id), u]));
  const names = new Map([...members].map(([id, m]) => [id, fullName(m) || m.email || "Owner"]));
  const homes = paidAheadHomes(input.links, units, names, today);

  const byMember = new Map<string, typeof homes>();
  for (const h of homes) byMember.set(h.memberId, [...(byMember.get(h.memberId) ?? []), h]);
  const owned = new Set(homes.map((h) => h.unitId));
  const noOwnerUnits = units.filter((u) => !owned.has(String(u.id))).map((u) => unitName(u.unit_number)).sort((a, b) => a.localeCompare(b, "en-US", { numeric: true }));

  // ── Dues the worker has yet to make ────────────────────────────────────
  const active = new Set([...members].filter(([, m]) => m.status == null || m.status === "active").map(([id]) => id));
  const billable = billableLinksOf(input.links, active);
  const facts = unitFactsOf(input.units);
  const schedules = input.schedules.filter((s) => s.status === "active").map((s) => ({ ...s, amount: Number(s.amount) || 0 }));
  const split = new Map(schedules.map((s) => [String(s.id), splitsByOwner(s as any)]));
  const horizon = shiftDay(today, 400);
  const run = (rows: any[], keys?: Set<string>): DuesPlan =>
    planDuesRun(orgId, rows, facts, billable, input.funds, horizon, keys, featureOn(input.modules, "funds"));
  const ahead = run(schedules, existingScheduleKeys(input.scheduleCharges as any[], (id) => split.get(id) === true));
  // The whole cycle, billed or not: what "Your dues" says.
  const cycle = run(schedules.map((s) => ({ ...s, last_generated_period: null })));
  const scheduleById = new Map(schedules.map((s) => [String(s.id), s]));

  const households: LaunchHousehold[] = [];
  for (const [memberId, mine] of byMember) {
    const member = members.get(memberId);
    const charges = input.charges.filter((c) => idOf(c.member) === memberId);
    const rows = charges.map((c) => ({
      id: String(c.id),
      fundId: idOf(c.fund),
      remainingCents: Math.max(0, centsOf(c.amount) - centsOf(c.amount_paid)),
      dueDate: c.due_date ? String(c.due_date).slice(0, 10) : null,
      requestType: c.request_type ?? null,
      part: chargePartOf(c.metadata),
      createdAt: c.date_created ?? null,
    }));
    const credit = input.credit.get(memberId) ?? 0;
    const covers = credit > 0 ? creditCoverage(credit, rows, input.order) : new Map<string, number>();
    const used = [...covers.values()].reduce((s, c) => s + c, 0);
    let spare = Math.max(0, credit - used);
    const onWay = chargesOnTheirWay(
      input.pending.filter((p) => idOf(p.member) === memberId) as any[],
      charges as any[],
    );
    const pinned = new Set(ORDER_RULES[input.order].pinned);
    const funds = new Map(input.funds.map((f) => [String(f.id), String(f.name ?? "")]));
    const operating = String(input.funds.find((f) => f.kind === "operating")?.name ?? "Operating");

    const homeUnit = mine[0]!.unitId;
    const launchUnits = new Map<string, LaunchUnit>(
      mine.map((h) => [h.unitId, { unitId: h.unitId, label: unitName(h.unitNumber), owed: [], later: [], firstBill: null, duesWords: null }]),
    );
    /** A charge on a home since sold keeps its own heading. */
    const unitFor = (id: string | null): LaunchUnit => {
      const key = id ?? homeUnit;
      let u = launchUnits.get(key);
      if (!u) {
        u = { unitId: key, label: unitName(unitById.get(key)?.unit_number), owed: [], later: [], firstBill: null, duesWords: null };
        launchUnits.set(key, u);
      }
      return u;
    };

    let onItsWayCents = 0;
    const upcomingDues: Array<{ unit: LaunchUnit; line: LaunchLine; fund: string }> = [];
    for (const [i, c] of charges.entries()) {
      const row = rows[i]!;
      if (row.remainingCents <= 0) continue;
      if (onWay.has(row.id)) {
        onItsWayCents += row.remainingCents;
        continue;
      }
      const cents = row.remainingCents - Math.min(covers.get(row.id) ?? 0, row.remainingCents);
      if (cents <= 0) continue;
      const unit = unitFor(idOf(c.unit));
      const fund = (row.fundId && funds.get(row.fundId)) || operating;
      const dues = row.requestType === "monthly_dues" && c.source === "schedule";
      const label =
        row.requestType === "balance_forward"
          ? `${row.part === "fees" ? "Old fees and interest" : "Balance brought forward"} · ${fund}`
          : dues && row.dueDate
            ? `${formatCalendarDay(row.dueDate, { month: "long", year: "numeric" })} dues · ${fund}`
            : `${String(c.title ?? "Charge")} · ${fund}`;
      const line: LaunchLine = { chargeId: row.id, label, cents, dueDate: row.dueDate };
      const isPinned = pinned.has(chargeKindOf(row.requestType, row.part));
      if (isPinned || !row.dueDate || row.dueDate <= today) unit.owed.push(line);
      else if (dues) upcomingDues.push({ unit, line, fund });
      else unit.later.push(line);
    }

    // The first dues bill per home: a posted one coming up, else the worker's next.
    for (const unit of [...launchUnits.values()]) {
      const posted = upcomingDues.filter((d) => d.unit === unit);
      const postedDue = posted.map((d) => d.line.dueDate!).sort()[0] ?? null;
      const planned = ahead.periods.flatMap((p) => p.charges.filter((c) => c.memberId === memberId && c.unitId === unit.unitId).map((c) => ({ ...c, installment: p.installment })));
      const plannedDue = planned.map((c) => c.dueDate).sort()[0] ?? null;
      const due = postedDue && (!plannedDue || postedDue <= plannedDue) ? postedDue : plannedDue;
      if (!due) continue;
      const fromPosted = posted.filter((d) => d.line.dueDate === due);
      for (const d of posted) if (d.line.dueDate !== due) unit.later.push(d.line);
      const fromPlan = planned.filter((c) => c.dueDate === due);
      const installment = fromPlan[0]?.installment ?? cycle.periods.find((p) => p.due === due)?.installment;
      const month = formatCalendarDay(due, { month: "long", year: "numeric" });
      const label = `${month} dues${installment ? ` (${installmentPart(installment)})` : ""}`;
      let cents = fromPosted.reduce((s, d) => s + d.line.cents, 0);
      const chargeIds = fromPosted.map((d) => d.line.chargeId);
      let postsOn: string | null = null;
      if (fromPlan.length) {
        let planCents = fromPlan.reduce((s, c) => s + c.cents, 0);
        const covered = Math.min(spare, planCents);
        spare -= covered;
        planCents -= covered;
        cents += planCents;
        if (!fromPosted.length) {
          const s = scheduleById.get(fromPlan[0]!.scheduleId);
          postsOn = firstRunDay(due, Number(s?.generate_days_ahead ?? 14), today);
        }
      }
      unit.firstBill = { label, cents, dueDate: due, postsOn, chargeIds };
      unit.duesWords = duesWords(cycle, memberId, unit.unitId, due, scheduleById);
    }

    const list = [...launchUnits.values()];
    const soon = shiftDay(today, PAY_NOW_DAYS);
    const within = (d: string | null) => d == null || d <= soon;
    const owedTodayCents = list.reduce((s, u) => s + u.owed.reduce((a, l) => a + l.cents, 0), 0);
    let toPayNowCents = owedTodayCents;
    const payNowChargeIds = list.flatMap((u) => u.owed.map((l) => l.chargeId));
    for (const u of list) {
      for (const l of u.later.filter((x) => within(x.dueDate))) {
        toPayNowCents += l.cents;
        payNowChargeIds.push(l.chargeId);
      }
      if (u.firstBill && within(u.firstBill.dueDate)) {
        toPayNowCents += u.firstBill.cents;
        payNowChargeIds.push(...u.firstBill.chargeIds);
      }
    }

    // Who is named and who is copied: every current owner of the homes, billed first.
    const unitIds = new Set(mine.map((h) => h.unitId));
    const current = input.links.filter((l) => l.status !== "archived" && unitIds.has(idOf(l.unit_id) ?? "") && isCurrentLink(l, new Date(`${today}T12:00:00Z`)));
    const ownerIds = current.filter((l) => (l.member_type ?? "owner") === "owner").map((l) => idOf(l.member_id)!).filter((id) => members.has(id));
    const owners = [...new Set([memberId, ...ownerIds])];
    const coOwners = owners.slice(1).sort((a, b) => (names.get(a) ?? "").localeCompare(names.get(b) ?? ""));
    const people = [memberId, ...coOwners];
    const reps = current.filter((l) => l.can_manage_billing === true).map((l) => idOf(l.member_id)!).filter((id) => members.has(id) && !people.includes(id));
    const recipients: LaunchRecipient[] = [];
    for (const id of [...people, ...reps]) {
      const email = emailOf(members.get(id));
      if (email && !recipients.some((r) => r.email === email)) recipients.push({ memberId: id, name: names.get(id) ?? "Owner", email });
    }

    // The mailing address, else the home's, else the community's with the unit number.
    const home = unitById.get(homeUnit);
    let addressSource: LaunchHousehold["addressSource"] = "mailing";
    let address = addressLines(member?.mailing_address);
    if (!address.length) {
      addressSource = "unit";
      address = addressLines(home?.address);
    }
    if (!address.length) {
      addressSource = "community";
      address = addressLines(input.community, unitName(home?.unit_number));
    }

    households.push({
      memberId,
      names: joinNames(people.map((id) => names.get(id) ?? "Owner")),
      greeting: joinNames(people.map((id) => String(members.get(id)?.first_name ?? "").trim() || names.get(id) || "Owner")),
      address,
      addressSource,
      units: list,
      owedTodayCents,
      onItsWayCents,
      creditCents: credit,
      toPayNowCents,
      payNowChargeIds,
      recipients,
      letterOnly: !recipients.length,
    });
  }

  households.sort((a, b) => a.units[0]!.label.localeCompare(b.units[0]!.label, "en-US", { numeric: true }));
  const firstDue = households.flatMap((h) => h.units.map((u) => u.firstBill?.dueDate)).filter((d): d is string => !!d).sort()[0] ?? null;
  return {
    households,
    noOwnerUnits,
    totalCents: households.reduce((s, h) => s + h.toPayNowCents, 0),
    lettersOnly: households.filter((h) => h.letterOnly).length,
    firstDue,
    duesRefused: !!ahead.refused || !!cycle.refused,
  };
}

const EVERY: Record<string, string> = { monthly: "a month", quarterly: "a quarter", semiannual: "every six months", annual: "a year" };

/** "Your dues: $1,600.00 a quarter, billed monthly: $533.33, $533.33, $533.34." Null when a part is prorated. */
function duesWords(cycle: DuesPlan, memberId: string, unitId: string, due: string, schedules: Map<string, any>): string | null {
  const mine = (p: DuesPlan["periods"][number]) => p.charges.filter((c) => c.memberId === memberId && c.unitId === unitId);
  const at = cycle.periods.find((p) => p.due === due && mine(p).length);
  if (!at) return null;
  const parts = at.installment ? cycle.periods.filter((p) => p.installment?.periodStart === at.installment!.periodStart) : [at];
  const amounts = parts.map((p) => mine(p));
  if (amounts.some((a) => !a.length || a.some((c) => c.prorated))) return null;
  if (at.installment && parts.length !== at.installment.of) return null;
  const each = amounts.map((a) => a.reduce((s, c) => s + c.cents, 0));
  const total = each.reduce((s, c) => s + c, 0);
  const schedule = schedules.get(amounts[0]![0]!.scheduleId);
  const every = EVERY[cadenceOf(schedule)] ?? "each period";
  return at.installment
    ? `Your dues: ${usd(total)} ${every}, billed monthly: ${each.map(usd).join(", ")}.`
    : `Your dues: ${usd(total)} ${every}.`;
}

// ── What a household's letter and email list ───────────────────────────────

export interface LaunchRow {
  text: string;
  amount: string;
}

export interface LaunchBill {
  /** Per home: its posted lines. */
  homes: Array<{ label: string; rows: LaunchRow[] }>;
  /** "Your dues: …", once when every home's is the same, else by home. */
  duesWords: string[];
  /** Null when nothing is owed today: `nothingWords` says it instead. */
  owedToday: string | null;
  firstBills: LaunchRow[];
  later: LaunchRow[];
  toPayNow: string | null;
  nothingWords: string | null;
  /** Notes under the lines (a payment on its way, a bill not yet online). */
  notes: string[];
}

function duesLines(h: LaunchHousehold): string[] {
  const said = h.units.filter((u) => u.duesWords);
  if (h.units.length < 2) return said.map((u) => u.duesWords!);
  const same = said.length === h.units.length && said.every((u) => u.duesWords === said[0]!.duesWords);
  if (same) return [said[0]!.duesWords!.replace("Your dues:", "Your dues for each home:")];
  return said.map((u) => `${u.label}: ${u.duesWords}`);
}

/** The heading over the bills after today, on the letter and in its email. */
export const BILLS_COMING_DUE = "Bills coming due";

export function launchBill(h: LaunchHousehold): LaunchBill {
  const many = h.units.length > 1;
  const nothing = h.owedTodayCents === 0 && h.onItsWayCents === 0 && !h.units.some((u) => u.later.length);
  const firstBills = h.units.flatMap((u) =>
    u.firstBill && u.firstBill.cents > 0
      ? [{ text: `${u.firstBill.label}${many ? ` · ${u.label}` : ""} · due ${shortDate(u.firstBill.dueDate)}`, amount: usd(u.firstBill.cents) }]
      : [],
  );
  const notes: string[] = [];
  if (h.onItsWayCents > 0) notes.push(`${usd(h.onItsWayCents)} is already on its way and is not included.`);
  // With nothing listed (the credit covers what comes due), "these amounts" points at nothing.
  if (h.creditCents > 0) notes.push(nothing ? `Your credit of ${usd(h.creditCents)} goes toward your next bills.` : `Your credit of ${usd(h.creditCents)} is taken off these amounts.`);
  const soon = h.units.flatMap((u) => (u.firstBill?.postsOn && h.toPayNowCents > h.owedTodayCents ? [u.firstBill.postsOn] : [])).sort()[0];
  if (soon && !nothing) notes.push(`The new dues bill shows online from ${monthDay(soon)}.`);

  let nothingWords: string | null = null;
  if (nothing) {
    const firstDue = h.units.flatMap((u) => (u.firstBill && u.firstBill.cents > 0 ? [u.firstBill] : [])).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const cents = firstDue.filter((b) => b.dueDate === firstDue[0]?.dueDate).reduce((s, b) => s + b.cents, 0);
    nothingWords = firstDue.length ? `Nothing is owed today. Your first bill, ${usd(cents)}, is due ${shortDate(firstDue[0]!.dueDate)}.` : "Nothing is owed today.";
  }

  return {
    homes: h.units.map((u) => ({
      label: u.label,
      rows: u.owed.map((l) => ({ text: l.label, amount: usd(l.cents) })),
    })),
    duesWords: duesLines(h),
    owedToday: nothing ? null : usd(h.owedTodayCents),
    firstBills: nothing ? [] : firstBills,
    later: h.units.flatMap((u) => u.later.map((l) => ({ text: `${l.label}${many ? ` · ${u.label}` : ""}${l.dueDate ? ` · due ${shortDate(l.dueDate)}` : ""}`, amount: usd(l.cents) }))),
    toPayNow: nothing ? null : usd(h.toPayNowCents),
    nothingWords,
    notes,
  };
}

// ── Why a household has no code, and the checks (§4.5) ──────────────────────

export interface CodeFacts {
  linksOn: boolean;
  org: { is_demo?: boolean | null; modules?: unknown; stripe_connect_account_id?: string | null; connect_charges_enabled?: boolean | null };
  quickbooksLeads: boolean;
}

export function noCodeReason(f: CodeFacts, memberStatus: string | null | undefined): string {
  if (!f.linksOn) return "Paying from a link is off for HOA Connect";
  if (f.org.is_demo) return "The demo community takes no payments";
  if (!featureOn(f.org.modules, "payments")) return "Online payments are off";
  if (!featureOn(f.org.modules, "pay_links")) return "Paying from a link is turned off";
  if (f.quickbooksLeads) return "QuickBooks leads the books";
  if (!f.org.stripe_connect_account_id || f.org.connect_charges_enabled !== true) return "Payouts aren't set up yet";
  if (memberStatus && memberStatus !== "active") return "This owner isn't active";
  return "The link couldn't be made";
}

export interface LaunchCheck {
  id: "no_code" | "no_owner" | "no_address" | "letter_only" | "no_dues" | "dues_refused" | "links_expiring";
  level: "warn" | "info";
  title: string;
  items: string[];
}

const homesOf = (h: LaunchHousehold) => `${h.units.map((u) => u.label).join(", ")} (${h.names})`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function launchChecks(
  plan: LaunchPlan,
  opts: { asOf: string; noCode: ReadonlyArray<{ memberId: string; why: string }>; linkExpiry: ReadonlyMap<string, string> },
): LaunchCheck[] {
  const out: LaunchCheck[] = [];
  const by = new Map(plan.households.map((h) => [h.memberId, h]));
  const push = (id: LaunchCheck["id"], level: LaunchCheck["level"], items: string[], title: string) => {
    if (items.length) out.push({ id, level, title, items });
  };

  const noCode = opts.noCode.flatMap((n) => (by.get(n.memberId) ? [`${homesOf(by.get(n.memberId)!)}: ${n.why}`] : []));
  push("no_code", "warn", noCode, `${count(noCode.length, "household has", "households have")} no pay code`);
  push("no_owner", "warn", plan.noOwnerUnits, `${count(plan.noOwnerUnits.length, "home has", "homes have")} no owner, so no letter`);
  if (plan.duesRefused) out.push({ id: "dues_refused", level: "warn", title: "The next dues bill can't be worked out", items: ["Add a percentage interest to every home."] });
  const noDues = plan.households.flatMap((h) => h.units.filter((u) => !u.firstBill && !u.owed.length && !u.later.length).map((u) => `No dues set up for ${u.label}`));
  push("no_dues", "warn", noDues, `${count(noDues.length, "home says", "homes say")} nothing is owed and has no dues set up`);

  const soonest = shiftDay(opts.asOf, LINK_MIN_DAYS);
  const expiring = [...opts.linkExpiry].filter(([id, day]) => by.has(id) && day < soonest);
  push(
    "links_expiring",
    "warn",
    expiring.map(([id, day]) => `${homesOf(by.get(id)!)}: works until ${shortDate(day)}`),
    "Mint fresh links: Make It Again",
  );

  const toUnit = plan.households.filter((h) => h.addressSource !== "mailing").map(homesOf);
  push("no_address", "info", toUnit, `${count(toUnit.length, "letter goes", "letters go")} to the unit (no mailing address)`);
  const letterOnly = plan.households.filter((h) => h.letterOnly).map(homesOf);
  push("letter_only", "info", letterOnly, `${count(letterOnly.length, "household gets", "households get")} a letter only (no email)`);
  return out;
}
