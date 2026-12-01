#!/usr/bin/env npx tsx
/**
 * Card-anatomy audit — shadcn CardHeader/CardFooter used outside the card
 * patterns, and footers holding two or more buttons (plan §3.5).
 *
 * A card is a Record tile, a Grouped list, a Summary strip or a Callout; the
 * parts are what a hand-made card is built from. A RATCHET: Session 7b sweeps
 * the list down.
 *
 * Usage:
 *   pnpm audit:card-anatomy           # report (always exits 0)
 *   pnpm audit:card-anatomy --list    # every finding
 *   pnpm audit:card-anatomy --check   # the gate — exits 1 above the baseline
 */
import { runFileAudit } from "./lib/audit-kit";
import { findCardAnatomy } from "./lib/audit-matchers";

/**
 * ⚠️ NEVER raise this — see scripts/lib/audit-kit.ts.
 *
 * 2026-12-01 (operate-first Session 7a) — measured **70**.
 * 2026-12-01 (operate-first Session 7b) — CategoryManager: **69**; InvitationAcceptForm: **68**;
 * InviteMemberForm: **65** (its header and Reset/Send row are plain, not shadcn parts);
 * OrganizationSetupForm: **62** (wizard header and Back/Continue row are plain);
 * TransitionWizard: **57** (five step headers are plain); ModulesForm: **56**;
 * OrganizationInfoForm: **55**; ConnectPayoutsCard: **54**; AnnouncementsList: **53**;
 * RecentEmailsList: **52**; EmailPage: **51**; EmailSenderForm: **49**; RemindersSettingsForm: **46**;
 * PaymentSettingsForm: **42**; SettingsDataPage: **40**; request-join: **38**; UsersPage: **35**;
 * MembersPage: **32**; SettingsPropertyManagementPage: **29**; AdminActivityPage: **24**;
 * SubscriptionSettingsCard: **17**; EmailComposePage: **10**; EmailDetailPage: **5**;
 * MemberDashboardPage: **0** (the sweep is done; the audit is at zero).
 */
const BASELINE = 0;

runFileAudit({
  name: "card-anatomy",
  script: "audit-card-anatomy.ts",
  baseline: BASELINE,
  globs: ["app/**/*.vue"],
  exclude: (f) => f.startsWith("app/components/ui/"),
  scan: (src) => findCardAnatomy(src),
  fix: [
    "Use a pattern: <AppRecordTile>, <AppGroupedList>, <AppSummaryStrip>, or the callout (docs/plan-operate-first-ux.md §3.5).",
    "Edit and Delete go in the tile's menu, not a footer button stack.",
    "Tag a deliberate card `allow-card-anatomy: <why>`.",
  ],
});
