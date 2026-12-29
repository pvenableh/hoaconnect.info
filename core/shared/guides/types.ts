/** Guides and hints (docs/spec-guides.md §2). Help is data. Pure. */
import type { PaymentSetup } from "../payments/options";

export type GuideAudience = "admin" | "treasurer" | "board" | "manager" | "bookkeeper" | "owner";
export type SetupLetter = "A" | "B" | "C" | "D";
export type GuideLawKey = "fl_718" | "fl_720";

export type GuideScreen =
  | "ways-to-pay" | "payment-setup" | "dues" | "funds" | "bank-setup" | "quickbooks"
  | "payments" | "receivables" | "bank" | "transfers" | "opening" | "go-live"
  | "expenses" | "reports" | "bookkeeping" | "money-approvals" | "communities"
  | "past-years" | "owner-pay" | "owner-account";

export interface GuideStep {
  /** One sentence or two short ones; may use {community} {system} {recorder}. */
  text: string;
  /** Under the community, e.g. "/admin/settings/ways-to-pay". */
  link?: { label: string; path: string };
}

export interface GuideLaw {
  cite: string;
  url: string;
  checked: string;
  confirmed: boolean;
  laws: GuideLawKey[];
}

export interface Guide {
  id: string;
  title: string;
  summary: string;
  screens: readonly GuideScreen[];
  audience: readonly GuideAudience[];
  setups: readonly SetupLetter[] | "all";
  steps: readonly GuideStep[];
  law?: GuideLaw;
  needs?: (ctx: GuideContext) => boolean;
}

/** What the server says about the community (GET /api/org/guides/context). */
export interface GuideOrgContext {
  /** False until the payment options schema is applied: no guide or hint is drawn. */
  on: boolean;
  setup: PaymentSetup;
  law: GuideLawKey | null;
  recorder: "app" | "bookkeeper";
  quickbooksPush: boolean;
  community: string;
  system: string;
}

export interface GuideContext {
  screen: GuideScreen;
  audience: GuideAudience[];
  setup: SetupLetter;
  law: GuideLawKey | null;
  recorder: "app" | "bookkeeper";
  quickbooksPush: boolean;
  names: { community: string; system: string };
}

export interface Hint {
  id: string;
  text: string;
  audience: readonly GuideAudience[];
  setups: readonly SetupLetter[] | "all";
  needs?: (ctx: GuideContext) => boolean;
}
