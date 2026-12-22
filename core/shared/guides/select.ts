/** Which guides a person sees on a screen (docs/spec-guides.md §2). Pure. */
import type { Capability } from "../permissions";
import type { RoleContext } from "../roles/role-context";
import type { PaymentSetup } from "../payments/options";
import { GUIDES, OWNER_SCREENS } from "./index";
import type { Guide, GuideAudience, GuideContext, GuideOrgContext, GuideScreen, Hint, SetupLetter } from "./types";

export const GUIDES_PER_SCREEN = 6;

const LETTERS: Record<PaymentSetup, SetupLetter> = {
  hoa_connect: "A",
  quickbooks_app_bills: "B",
  quickbooks_bookkeeper_bills: "C",
  other_system: "D",
};

export const setupLetter = (setup: PaymentSetup): SetupLetter => LETTERS[setup];

export function audienceFrom(role: RoleContext | null | undefined, caps: readonly (Capability | string)[]): GuideAudience[] {
  if (!role) return [];
  const out: GuideAudience[] = [];
  if (role.hats.admin) out.push("admin");
  if (role.hats.board) {
    out.push("board");
    if (caps.includes("money:enter")) out.push("treasurer");
  }
  if (role.hats.manager && role.areas.billing?.canWork) out.push("manager");
  if (role.hats.manager && role.areas.bookkeeper?.canWork) out.push("bookkeeper");
  if (role.residency === "owner") out.push("owner");
  return out;
}

export function guideContext(screen: GuideScreen, org: GuideOrgContext, audience: GuideAudience[]): GuideContext {
  return {
    screen,
    audience,
    setup: setupLetter(org.setup),
    law: org.law,
    recorder: org.recorder,
    quickbooksPush: org.quickbooksPush,
    names: { community: org.community, system: org.system },
  };
}

/** On an owner screen only the owner's help shows, whatever else the person is. */
const audienceHere = (ctx: GuideContext): GuideAudience[] =>
  OWNER_SCREENS.includes(ctx.screen) ? ctx.audience.filter((a) => a === "owner") : ctx.audience;

function fits(item: Pick<Guide, "audience" | "setups" | "needs">, audience: GuideAudience[], ctx: GuideContext): boolean {
  if (!item.audience.some((a) => audience.includes(a))) return false;
  if (item.setups !== "all" && !item.setups.includes(ctx.setup)) return false;
  // QuickBooks is frozen (docs/plan-fund-ledger.md §3.4): a B or C only item shows only with QUICKBOOKS_PUSH=1.
  if (item.setups !== "all" && item.setups.every((s) => s === "B" || s === "C") && !ctx.quickbooksPush) return false;
  return !item.needs || item.needs(ctx);
}

export function guidesFor(ctx: GuideContext, all: readonly Guide[] = GUIDES): Guide[] {
  const audience = audienceHere(ctx);
  return all
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => g.screens.includes(ctx.screen) && fits(g, audience, ctx))
    .filter(({ g }) => !g.law || (ctx.law !== null && g.law.laws.includes(ctx.law)))
    .sort((a, b) => a.g.screens.length - b.g.screens.length || a.i - b.i)
    .slice(0, GUIDES_PER_SCREEN)
    .map(({ g }) => g);
}

/** A hint beside a control: owner hints are marked owner, so no screen is needed. */
export function hintFits(hint: Hint, ctx: GuideContext): boolean {
  return fits(hint, ctx.audience, ctx);
}

const RECORDER = {
  app: "HOA Connect records Zelle, checks and cash, then writes them to QuickBooks. Your bookkeeper doesn't enter them.",
  bookkeeper: "Your bookkeeper records Zelle, checks and cash in QuickBooks. They show here by themselves.",
} as const;

export function fillGuide(g: Guide, ctx: GuideContext): Guide {
  const fill = (s: string) =>
    s.replaceAll("{community}", ctx.names.community).replaceAll("{system}", ctx.names.system).replaceAll("{recorder}", RECORDER[ctx.recorder]);
  return { ...g, title: fill(g.title), summary: fill(g.summary), steps: g.steps.map((s) => ({ ...s, text: fill(s.text) })) };
}

/** "Florida Statutes 718.116(3), read December 20, 2026." */
export function lawFoot(g: Guide): string {
  if (!g.law) return "";
  const read = new Date(`${g.law.checked}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `Florida Statutes ${g.law.cite}, read ${read}.${g.law.confirmed ? "" : " Ask your association's attorney before relying on this."}`;
}
