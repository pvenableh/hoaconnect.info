/** HOA Connect keeps the books, and in some rows B and C (docs/spec-guides.md §6). */
import type { Guide } from "./types";

const DUES = { label: "Open Dues", path: "/admin/settings/dues" };
const RECEIVABLES = { label: "Open Receivables", path: "/admin/receivables" };

export const APP_BOOKS_GUIDES: readonly Guide[] = [
  {
    id: "bill-dues",
    title: "Sending bills",
    summary: "Set the amount once. Bills then post by themselves.",
    screens: ["dues", "payments"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["A", "B"],
    steps: [
      { text: "Set the amount and the day bills go out.", link: DUES },
      { text: "Bills post by themselves on that day, one for each household." },
      { text: "Add a one-time charge when you need it.", link: { label: "Open Payments", path: "/admin/payments" } },
      { text: "Owners see the bill and every way to pay it." },
    ],
  },
  {
    id: "record-payment",
    title: "Recording a Zelle, check or cash payment",
    summary: "Check the name and amount, then record it.",
    screens: ["receivables", "bank"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["A", "B", "C"],
    needs: (ctx) => ctx.setup !== "C" || ctx.recorder === "app",
    steps: [
      { text: "Open Receivables. Deposits we recognize show the household and why.", link: RECEIVABLES },
      { text: "Check the name and amount, then record it." },
      { text: "No match? Choose the household yourself. We remember it next time." },
      { text: "A payment that covers two funds is split for you." },
    ],
  },
  {
    id: "told-us",
    title: "\u201cI've sent it\u201d notices",
    summary: "An owner can tell you a payment is on the way.",
    screens: ["receivables", "payments"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["A", "B", "C"],
    steps: [
      { text: "An owner can say they sent a payment. It doesn't change their balance." },
      { text: "When the money arrives, record it and the notice closes." },
      { text: "After 10 days without the money, the notice is listed on Payments for you to look into." },
    ],
  },
  {
    id: "bank-check",
    title: "Checking the bank",
    summary: "Match each line the bank shows.",
    screens: ["bank"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["A"],
    steps: [
      { text: "Each line from the bank is a payment, an expense, a transfer or still open.", link: { label: "Open Bank", path: "/admin/bank" } },
      { text: "Match the open ones. A line can be used once." },
      { text: "When nothing is open, the month is ready to check." },
    ],
  },
  {
    id: "month-check",
    title: "Checking the month",
    summary: "One person checks the month. A different person signs it off.",
    screens: ["reports", "bank"],
    audience: ["admin", "treasurer", "manager", "board"],
    setups: ["A"],
    steps: [
      { text: "Open Finances. The line at the top says whether the month agrees with the bank.", link: { label: "Open Finances", path: "/finances" } },
      { text: "The person checking types the bank's closing balance for that month's statement." },
      { text: "Go through the things listed. Mark the month checked once it agrees." },
      { text: "A different person signs the month off. The person who checked it can't." },
      { text: "Once signed off, the month is locked. A late correction goes in the open month." },
    ],
  },
  {
    id: "first-day",
    title: "Your first day",
    summary: "Start the books with what each household owed.",
    screens: ["opening", "go-live"],
    audience: ["admin", "treasurer"],
    setups: ["A", "B"],
    steps: [
      { text: "Pick the first day of the new books.", link: { label: "Open Opening Balances", path: "/admin/payments/opening" } },
      { text: "Enter what each household owed the evening before." },
      { text: "The board approves the balances." },
      { text: "Bills start on or after that day." },
    ],
  },
  {
    id: "fund-reports",
    title: "What each fund has",
    summary: "Money in, money out and what is left.",
    screens: ["reports", "funds", "payments"],
    audience: ["admin", "treasurer", "board"],
    setups: ["A", "B"],
    steps: [
      { text: "Each fund shows money in, money out and what is left.", link: { label: "Open Finances", path: "/finances" } },
      { text: "Compare it with the bank account for that fund." },
      { text: "A difference is usually a transfer still to be made." },
    ],
  },
  {
    id: "expenses-a",
    title: "Bills the association pays",
    summary: "Add the bill, have it approved, mark it paid.",
    screens: ["expenses"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["A", "D"],
    steps: [
      { text: "Add the bill and choose the fund that pays it.", link: { label: "Open Expenses", path: "/admin/expenses" } },
      { text: "Money going out is approved on the board before it is paid." },
      { text: "Mark it paid when the bank payment goes out." },
    ],
  },
  {
    id: "year-end-a",
    title: "Giving your accountant the year",
    summary: "One year-end pack has the year's books in one download.",
    screens: ["bookkeeping", "reports"],
    audience: ["admin", "treasurer", "bookkeeper"],
    setups: ["A"],
    steps: [
      { text: "Download the year-end pack on Statements. Until the year is closed, it is marked as a draft.", link: { label: "Open Statements", path: "/finances/statements" } },
      { text: "It holds the statements, every month check, transfers, the budget and a list of source documents." },
      { text: "Under For your accountant, download the journal file. Your accountant can load it into their own books." },
      { text: "No accountant? At year end the treasurer answers the unpaid bills step.", link: { label: "Open Year End", path: "/finances/year-end" } },
      { text: "Taxes and payroll are your accountant's work, not HOA Connect's." },
    ],
  },
];
