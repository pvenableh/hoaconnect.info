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
      { text: "The month is done when nothing is open." },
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
    summary: "Download a pack for each month.",
    screens: ["bookkeeping", "reports"],
    audience: ["admin", "bookkeeper"],
    setups: ["A"],
    steps: [
      { text: "Download the Bookkeeper's Pack for each month of the year.", link: { label: "Open Bookkeeping", path: "/manage/bookkeeping" } },
      { text: "It has the bills, payments, deposits and expenses by fund." },
      { text: "Taxes and payroll are your accountant's work, not HOA Connect's." },
    ],
  },
];
