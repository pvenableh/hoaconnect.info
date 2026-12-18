// The "for every resident" section at the bottom of every public site: what
// HOA Connect gives each person in the community, in HOA Connect's own words.
// The same on every site, with the community's name and noun filled in; no
// admin wording (docs/plan-public-site-residents.md §3). Pure: no Vue.
import { featureIsOn, orgWithLockedKeys } from "../features/feature-state";
import { orgMemberNoun, type OrgType } from "../utils/terminology";

export interface ResidentFeature {
  key: string;
  icon: string;
  name: string;
  line: string;
}

/**
 * In the order they are drawn. Every key is a feature key in
 * core/shared/features/. The plan's "announcements" has no key there, so it is
 * not listed; its "assistant" is the callout below (RESIDENT_ASSISTANT).
 * Finances is `financial_reports`, which every finance level includes, so it
 * shows unless HOA Connect has locked it.
 */
export const RESIDENT_FEATURES: readonly ResidentFeature[] = [
  { key: "payments", icon: "lucide:credit-card", name: "Pay dues online", line: "See what you owe and pay by card or bank, with a receipt every time." },
  { key: "financial_reports", icon: "lucide:chart-pie", name: "Finances", line: "The budget and where the money goes, in plain charts, posted for everyone to see." },
  { key: "documents", icon: "lucide:folder-open", name: "Documents", line: "The declaration, rules, minutes and budgets, always the current copy." },
  { key: "meetings", icon: "lucide:calendar-days", name: "Meetings", line: "Dates, agendas and minutes, with a reminder before each one." },
  { key: "requests", icon: "lucide:wrench", name: "Requests", line: "Ask for a repair or an approval and follow it to the answer." },
  { key: "rules", icon: "lucide:scroll-text", name: "Rules", line: "The house rules in plain words, easy to search." },
  { key: "polls", icon: "lucide:vote", name: "Decisions", line: "Vote on what the community is deciding, from your phone." },
  { key: "directory", icon: "lucide:users", name: "Directory", line: "Find a neighbour or the board, with what each has chosen to share." },
  { key: "projects", icon: "lucide:hammer", name: "Projects", line: "What is being worked on in the building, and where it stands." },
];

/**
 * The Assistant is not a tile: it is the section's callout under the grid, so the
 * cap of eight never cuts it. Shown only where `ai_ask` is on (off when `ai` is
 * off or locked), like every tile.
 */
export interface ResidentCallout extends ResidentFeature {
  /** Questions a resident might ask, shown in quotes one at a time (the first alone under reduced motion). */
  examples: readonly string[];
}
export const RESIDENT_ASSISTANT: ResidentCallout = {
  key: "ai_ask",
  icon: "lucide:message-circle-question",
  name: "Ask the HOA",
  line: "Ask in your own words and get the answer from the community's own records, with where it came from.",
  // Each needs the community's records read together, not one rule looked up.
  examples: [
    "I'm renovating my kitchen. Which hours can contractors work, and do I need to book the elevator?",
    "Do I need board approval to replace my windows, and how long does it usually take?",
    "Can I rent out my unit, and what do I have to file with the board first?",
    "What happens if I'm late on dues, and when is my next payment due?",
  ],
};

/** The Assistant callout for a community, or null when its Assistant is off or locked. */
export function residentAssistant(org: { modules?: unknown; locked_keys?: unknown } | null | undefined): ResidentCallout | null {
  return featureIsOn(orgWithLockedKeys(org), RESIDENT_ASSISTANT.key) ? RESIDENT_ASSISTANT : null;
}

/** At most this many tiles are drawn. */
export const RESIDENT_TILES_MAX = 8;
/** Fewer than this many on: the section is not drawn. */
export const RESIDENT_TILES_MIN = 3;

/**
 * The tiles to draw for a community, from its public payload (`modules` and
 * `locked_keys`): the features it has on, a locked one never, at most eight.
 * Empty when fewer than three are on.
 */
export function residentFeatures(org: { modules?: unknown; locked_keys?: unknown } | null | undefined): ResidentFeature[] {
  const view = orgWithLockedKeys(org);
  const on = RESIDENT_FEATURES.filter((f) => featureIsOn(view, f.key)).slice(0, RESIDENT_TILES_MAX);
  return on.length < RESIDENT_TILES_MIN ? [] : on;
}

export interface ResidentsCopy {
  label: string;
  title: string;
  line: string;
}

/** The label, title and line, with the community's name and noun filled in. */
export function residentsCopy(org: { name?: unknown; type?: unknown } | null | undefined): ResidentsCopy {
  const noun = orgMemberNoun((org?.type ?? null) as OrgType).singular;
  const name = typeof org?.name === "string" && org.name.trim() ? org.name.trim() : "the community";
  return {
    label: `For every ${noun.toLowerCase()}`,
    title: "Everything about home, in one place",
    line: `Every ${noun.toLowerCase()} of ${name} has their own login, with all of this ready from the first day.`,
  };
}

export interface ResidentsAction {
  label: string;
  to: string;
}

/**
 * The section's one button. Signed out: the login. Signed in but not a member
 * here: a request to join. A member never sees the section, so "My portal" is
 * only a fallback.
 */
export function residentsAction(
  org: { type?: unknown } | null | undefined,
  slug: string,
  viewer: { signedIn?: boolean; member?: boolean } | null = null,
): ResidentsAction {
  const noun = orgMemberNoun((org?.type ?? null) as OrgType).singular;
  if (!viewer?.signedIn) return { label: `${noun} login`, to: "/auth/login" };
  if (viewer.member) return { label: "My portal", to: "/dashboard" };
  return { label: "Request access", to: `/${slug}/request-join` };
}

/** Whether the section draws: a member never sees it, and it needs three features on. */
export function residentsSectionDraws(
  org: { modules?: unknown; locked_keys?: unknown } | null | undefined,
  viewer: { member?: boolean } | null = null,
): boolean {
  return !viewer?.member && residentFeatures(org).length > 0;
}
