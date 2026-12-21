/** Setups B and C (docs/spec-guides.md §6). Nothing here names what plan §7 Q12 left unbuilt. */
import type { Guide, GuideContext } from "./types";

const PAGE = { label: "Open QuickBooks", path: "/admin/quickbooks" };
/** With writing off, HOA Connect only copies from QuickBooks, so these would be untrue. */
const writing = (ctx: GuideContext) => ctx.quickbooksPush;

export const QUICKBOOKS_GUIDES: readonly Guide[] = [
  {
    id: "own-company",
    title: "One QuickBooks company per association",
    summary: "The books belong to the association and stay with it.",
    screens: ["quickbooks", "ways-to-pay"],
    audience: ["admin", "manager", "bookkeeper"],
    setups: ["B", "C"],
    steps: [
      { text: "The association owns its own QuickBooks company." },
      { text: "Your bookkeeper is invited to it as the accountant." },
      { text: "The books stay with you if your manager or bookkeeper changes." },
      { text: "Several associations in one company? Use Another system until they are split.", link: { label: "Open Ways to Pay", path: "/admin/ways-to-pay" } },
    ],
  },
  {
    id: "connect",
    title: "Connecting QuickBooks",
    summary: "Sign in, check the company, then match households.",
    screens: ["quickbooks"],
    audience: ["admin", "manager", "bookkeeper"],
    setups: ["B", "C"],
    needs: writing,
    steps: [
      { text: "Sign in at Intuit and pick your association's company.", link: PAGE },
      { text: "Check the name we show you before you say yes." },
      { text: "Match each customer to a household." },
      { text: "Choose where payments post, or send the questions to your bookkeeper." },
    ],
  },
  {
    id: "who-owns-b",
    title: "Who does what",
    summary: "Bills are made here and copied to QuickBooks.",
    screens: ["quickbooks", "receivables", "payments"],
    audience: ["admin", "treasurer", "manager", "bookkeeper"],
    setups: ["B"],
    needs: writing,
    steps: [
      { text: "Bills are made here and copied to QuickBooks. Change them here only." },
      { text: "Online payments are copied too, against the bill." },
      { text: "{recorder}" },
      { text: "Expenses, payroll and taxes stay in QuickBooks." },
    ],
  },
  {
    id: "who-owns-c",
    title: "Who does what",
    summary: "Your bookkeeper makes the bills in QuickBooks.",
    screens: ["quickbooks", "receivables", "payments", "dues", "opening", "go-live"],
    audience: ["admin", "treasurer", "manager", "bookkeeper"],
    setups: ["C"],
    needs: writing,
    steps: [
      { text: "Your bookkeeper makes the bills in QuickBooks. They show here within about 10 minutes." },
      { text: "To change a bill, change it in QuickBooks." },
      { text: "If online payments are on, owners pay here and the payment is written to the bill in QuickBooks." },
      { text: "{recorder}" },
    ],
  },
  {
    id: "waiting",
    title: "When something is waiting",
    summary: "A payment is never held up by QuickBooks.",
    screens: ["quickbooks"],
    audience: ["admin", "manager"],
    setups: ["B", "C"],
    needs: writing,
    steps: [
      { text: "A payment is never held up by QuickBooks. Writing to it can wait." },
      { text: "Each line says what's wrong and what to do.", link: PAGE },
      { text: "Most waits are a household or an account not matched yet." },
    ],
  },
  {
    id: "duplicate",
    title: "The same payment twice",
    summary: "We stop and ask before keeping two.",
    screens: ["quickbooks", "receivables"],
    audience: ["admin", "manager", "bookkeeper"],
    setups: ["B", "C"],
    needs: writing,
    steps: [
      { text: "If QuickBooks has a payment like one of ours, we stop and ask." },
      { text: "Same payment: we keep one. If both are already in QuickBooks, delete the one your bookkeeper typed." },
      { text: "Two payments: we keep both." },
    ],
  },
  {
    id: "payout-match",
    title: "Matching Stripe payouts",
    summary: "One transfer in QuickBooks for each payout.",
    screens: ["bank", "bookkeeping", "reports"],
    audience: ["bookkeeper", "treasurer"],
    setups: ["B", "C"],
    needs: writing,
    steps: [
      { text: "Online payments wait in one clearing account in QuickBooks." },
      { text: "Each payout is written as one transfer to your bank account." },
      { text: "Match that transfer to the bank line." },
      { text: "Processing fees are written as their own entry." },
    ],
  },
  {
    id: "expenses-qb",
    title: "Bills the association pays",
    summary: "Your bookkeeper pays these in QuickBooks.",
    screens: ["expenses"],
    audience: ["admin", "treasurer", "manager", "bookkeeper"],
    setups: ["B", "C"],
    steps: [
      { text: "Your bookkeeper enters and pays these in QuickBooks." },
      { text: "HOA Connect doesn't write or change them there." },
      { text: "An expense added here is for the board to see. It isn't sent to QuickBooks." },
    ],
  },
];
