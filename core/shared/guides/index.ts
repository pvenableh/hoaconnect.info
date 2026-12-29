/** The registry (docs/spec-guides.md §2). Content is split by setup. */
import { APP_BOOKS_GUIDES } from "./app-books";
import { COMMON_GUIDES } from "./common";
import { FLORIDA_GUIDES } from "./florida";
import { OTHER_SYSTEM_GUIDES } from "./other-system";
import { OWNER_GUIDES } from "./owner";
import { QUICKBOOKS_GUIDES } from "./quickbooks";
import type { Guide, GuideScreen } from "./types";

export const GUIDES: readonly Guide[] = [
  ...COMMON_GUIDES,
  ...APP_BOOKS_GUIDES,
  ...QUICKBOOKS_GUIDES,
  ...OTHER_SYSTEM_GUIDES,
  ...OWNER_GUIDES,
  ...FLORIDA_GUIDES,
];

export const SCREEN_NAMES: Readonly<Record<GuideScreen, string>> = {
  "ways-to-pay": "Ways to Pay",
  "payment-setup": "Payment Setup",
  dues: "Dues",
  funds: "Funds",
  "bank-setup": "Bank Setup",
  quickbooks: "QuickBooks",
  payments: "Payments",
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
  "past-years": "Past Years",
  "owner-pay": "Paying Your Bill",
  "owner-account": "Your Account",
};

export const OWNER_SCREENS: readonly GuideScreen[] = ["owner-pay", "owner-account"];

/** Screens whose page is not built yet. F.2 must find this empty. */
export const PENDING_SCREENS: readonly GuideScreen[] = [];
