/** The registry (docs/spec-guides.md §2). Content is split by setup. */
import { COMMON_GUIDES } from "./common";
import type { Guide, GuideScreen } from "./types";

export const GUIDES: readonly Guide[] = [...COMMON_GUIDES];

export const SCREEN_NAMES: Readonly<Record<GuideScreen, string>> = {
  "ways-to-pay": "Ways to Pay",
  "payment-setup": "Payment Setup",
  dues: "Dues",
  funds: "Funds",
  "bank-setup": "Bank Setup",
  quickbooks: "QuickBooks",
  payments: "Payments",
  charges: "Charges",
  receivables: "Receivables",
  bank: "Bank",
  transfers: "Transfers",
  opening: "Opening Balances",
  "go-live": "Going Live",
  expenses: "Expenses",
  reports: "Financial Reports",
  bookkeeping: "Bookkeeping",
  "money-approvals": "Approvals",
  communities: "Your Communities",
  "owner-pay": "Paying Your Bill",
  "owner-account": "Your Account",
};

export const OWNER_SCREENS: readonly GuideScreen[] = ["owner-pay", "owner-account"];

/** Screens whose page is not built yet. F.2 must find this empty. */
export const PENDING_SCREENS: readonly GuideScreen[] = ["transfers"];
