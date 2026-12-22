/**
 * The two handoff sheets (docs/spec-guides.md §5). Pure. Neither carries an
 * owner's name, a balance, a Zelle address or a full account number.
 */
import type { MoneyPdfDoc } from "../reporting/receipt-pdf";
import { METHOD_NAMES, PAY_METHODS, SETUP_NAMES, type PaymentOptions, type PaymentSetup } from "../payments/options";
import { ownersOf, type Owner, type RecordKind } from "../quickbooks/owners";
import { accountQuestions, type AccountQuestion, type MapRow } from "../quickbooks/accounts";
import { GUIDES } from "./index";
import type { GuideLawKey } from "./types";

export interface HandoffCommon {
  community: string;
  /** Today, in words. */
  date: string;
}

export interface BookkeeperInput extends HandoffCommon {
  setup: "quickbooks_app_bills" | "quickbooks_bookkeeper_bills";
  recorder: "app" | "bookkeeper";
  funds: ReadonlyArray<{ id: string; name: string }>;
  tracking: { classes?: boolean; locations?: boolean } | null;
  map: readonly MapRow[];
}

export interface BoardInput extends HandoffCommon {
  setup: PaymentSetup;
  chosen: boolean;
  options: PaymentOptions;
  feePayer: "org" | "payer" | "card_only" | string | null;
  funds: ReadonlyArray<{ name: string; account: string | null }>;
  lateFee: { enabled: boolean; kind: string | null; amount: number | null; percent: number | null };
  interest: { enabled: boolean; rate: number | null };
  startDate: string | null;
  law: GuideLawKey | null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "community";
const table = (title: string, head: string[], body: string[][]) => ({ title, head, body, numeric: [] as number[], emptyText: "None" });
const list = (title: string, lines: string[]) => table(title, [], lines.map((l) => [l]));

function sheet(i: HandoffCommon, title: string, file: string, tables: MoneyPdfDoc["tables"]): MoneyPdfDoc {
  return {
    kind: "Handoff",
    title,
    subtitle: i.date,
    kpis: [],
    tables,
    footer: `Prepared from ${i.community}'s settings in HOA Connect`,
    notes: [`Prepared from ${i.community}'s settings in HOA Connect.`],
    filename: `${file}-${slug(i.community)}.pdf`,
  };
}

/** A stored date (YYYY-MM-DD) the way the sheet writes today's. */
const inWords = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

const PLACE: Record<Owner, string> = { app: "HOA Connect", quickbooks: "QuickBooks", other_system: "The other system" };

function whoDoesWhat(i: BookkeeperInput) {
  const mode = i.setup === "quickbooks_app_bills" ? "app_leads" : "quickbooks_leads";
  const owners = ownersOf({ setup: i.setup, link: { status: "live", mode, offline_recorder: i.recorder } });
  const row = (what: string, kind: RecordKind) => {
    const made = PLACE[owners[kind]];
    return [what, made, made === "HOA Connect" ? "HOA Connect and QuickBooks" : "QuickBooks and HOA Connect"];
  };
  return table("Who does what", ["What", "Made in", "Shows up in"], [
    row("Bills", "charge"),
    row("Online payments", "online_payment"),
    row("Zelle and bank payments", "offline_payment"),
    row("Checks and cash", "offline_payment"),
    row("Credits", "credit"),
    row("Fund transfers", "fund"),
    ["Expenses", "QuickBooks", "QuickBooks"],
  ]);
}

const NEEDS: Record<string, { name: (fund: string) => string; kind: string; use: string }> = {
  clearing: { name: () => "Stripe clearing", kind: "Bank or other current asset account", use: "Online payments until Stripe pays out" },
  bank: { name: (f) => `${f} bank account`, kind: "Bank account", use: "Payouts, Zelle and transfers" },
  fee: { name: () => "Processing fees", kind: "Expense account", use: "Card and bank fees" },
  receivable: { name: () => "Accounts Receivable", kind: "Accounts Receivable account", use: "What owners owe" },
  undeposited: { name: () => "Undeposited Funds", kind: "Bank or other current asset account", use: "Checks and cash before deposit" },
  item: { name: (f) => `${f} dues`, kind: "Product or service", use: "Bills" },
  credit_item: { name: () => "Credits", kind: "Product or service", use: "Credits and waivers" },
  class: { name: (f) => f, kind: "Class", use: "Which fund an entry belongs to" },
  location: { name: (f) => f, kind: "Location", use: "Which fund an entry belongs to" },
};

function companyNeeds(i: BookkeeperInput) {
  const mode = i.setup === "quickbooks_app_bills" ? "app_leads" : "quickbooks_leads";
  const questions: AccountQuestion[] = accountQuestions({ mode, tracking: i.tracking, funds: i.funds, accounts: [], items: [], classes: [], departments: [], map: i.map });
  const body = questions.map((q) => {
    const need = NEEDS[q.role]!;
    const fund = i.funds.find((f) => f.id === q.fundId)?.name ?? "";
    const chosen = i.map.find((m) => m.role === q.role && (m.fundId ?? null) === q.fundId && !m.requestType);
    return [chosen?.qboName || need.name(fund), need.kind, fund && q.role !== "class" && q.role !== "location" ? `${need.use} (${fund})` : need.use, chosen ? "Ready" : "To create"];
  });
  return table("What this QuickBooks company needs", ["Name", "Kind", "Used for", ""], body);
}

export function bookkeeperSheet(i: BookkeeperInput): MoneyPdfDoc {
  const b = i.setup === "quickbooks_app_bills";
  const dont = [
    ...(b ? ["Bill owners in QuickBooks. HOA Connect makes the bills."] : []),
    i.recorder === "app" ? "Enter online, Zelle, check or cash payments. HOA Connect records them." : "Enter online payments. HOA Connect records them.",
    "Delete a record whose note starts \"HOA Connect\".",
  ];
  return sheet(i, "For your bookkeeper", "for-your-bookkeeper", [
    whoDoesWhat(i),
    companyNeeds(i),
    list("Please don't", dont),
    list("Each month", [
      "Match each Stripe transfer to one bank line.",
      "Group checks into the deposit.",
      "The clearing account should equal what is on its way from Stripe.",
    ]),
    ...(b ? [] : [list("For the message on QuickBooks invoices", [`See all the ways to pay in HOA Connect, ${i.community}'s owner portal.`])]),
    table("Questions to answer", ["Question", "Answer"], [
      ["Which accounts should online payments and fees use?", "______________________"],
      ["Class or location for each fund?", "______________________"],
      ["How should processing fees post?", "______________________"],
      ["Are the books kept on an accrual or a cash basis?", "______________________"],
    ]),
  ]);
}

const NOT_DECIDED = "Not decided";
const FEE: Record<string, string> = { org: "The community pays it", payer: "The owner pays it", card_only: "The owner pays it on card only" };

function lateWords(i: BoardInput): string {
  const late = !i.lateFee.enabled
    ? "No late fee"
    : i.lateFee.kind === "greater_of"
      ? `Late fee: the greater of $${i.lateFee.amount ?? 0} or ${i.lateFee.percent ?? 0}%`
      : i.lateFee.kind === "percent"
        ? `Late fee: ${i.lateFee.amount ?? 0}%`
        : `Late fee: $${i.lateFee.amount ?? 0}`;
  const interest = i.interest.enabled && i.interest.rate ? `interest ${i.interest.rate}% a year` : "no interest";
  return `${late}; ${interest}`;
}

function fundAccounts(funds: BoardInput["funds"]): string {
  const named = funds.filter((f) => f.account);
  if (!named.length) return NOT_DECIDED;
  if (funds.length < 2) return "One fund, one account";
  return new Set(named.map((f) => f.account)).size === funds.length && named.length === funds.length ? "Yes, each fund has its own" : "No, some funds share one";
}

export function boardSheet(i: BoardInput): MoneyPdfDoc {
  const on = PAY_METHODS.filter((k) => i.options.methods[k]).map((k) => METHOD_NAMES[k]);
  const system = i.options.external?.label || "The other system";
  const recorder = i.setup === "other_system" ? system : i.options.offline_recorder === "bookkeeper" ? "Our bookkeeper" : "HOA Connect";
  // Who checks and signs off a month is set by grants on Finances (see Who Can See the Books); this sheet names where to look, not who.
  const books = i.setup === "hoa_connect"
    ? [
        ["Who checks and signs off each month", "Set under Who Can See the Books on Finances"],
        ["Who does year end", "Your accountant if you have one, otherwise the treasurer"],
      ]
    : [];
  const rows: string[][] = [
    ["How the community takes payments", i.chosen ? SETUP_NAMES[i.setup] : NOT_DECIDED],
    ["Which ways to pay", i.chosen && on.length ? on.join(", ") : NOT_DECIDED],
    ["Who pays the online fee", i.options.methods.online ? (FEE[i.feePayer ?? ""] ?? NOT_DECIDED) : "Online payments are off"],
    ["Who records Zelle and checks", i.chosen ? recorder : NOT_DECIDED],
    ["Does each fund have its own bank account", fundAccounts(i.funds)],
    ["Late fee and interest", lateWords(i)],
    ["Who approves transfers", "Two of the President, Treasurer and Secretary, or a majority of the board"],
    ...books,
    ["Start date", i.startDate ? inWords(i.startDate) : NOT_DECIDED],
  ];
  const florida = i.law ? GUIDES.filter((g) => g.law?.laws.includes(i.law!)) : [];
  return sheet(i, "Decisions for the board", "decisions-for-the-board", [
    table("Decisions", ["Decision", "Now"], rows),
    ...florida.map((g) =>
      list(`${g.title} (Florida Statutes ${g.law!.cite})`, g.steps.map((s) => s.text)),
    ),
    ...(florida.length ? [list("", [`Ask your association's attorney before relying on the Florida lines. Read ${inWords(florida[0]!.law!.checked)}.`])] : []),
  ]);
}
