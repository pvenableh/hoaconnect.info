/**
 * Florida (docs/spec-guides.md §6), shown by the community's law. Every guide
 * ships unconfirmed until counsel answers C1 to C5 (plan §7).
 */
import type { Guide, GuideLaw, GuideLawKey } from "./types";

const law = (cite: string, key: GuideLawKey): GuideLaw => {
  const [chapter] = cite.split(".");
  const section = cite.replace(/\(.*$/, "");
  return {
    cite,
    url: `http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0${chapter}/Sections/0${section}.html`,
    checked: "2026-12-20",
    confirmed: false,
    laws: [key],
  };
};

const EVERYONE = ["admin", "treasurer", "board", "manager", "bookkeeper", "owner"] as const;
const BOARD = ["treasurer", "board", "manager"] as const;

type Shared = Omit<Guide, "id" | "law" | "steps" | "setups">;

const pair = (id: string, shared: Shared, condo: [string, string[]], hoa: [string, string[]]): Guide[] =>
  ([["condo", "fl_718", condo], ["hoa", "fl_720", hoa]] as const).map(([suffix, key, [cite, steps]]) => ({
    ...shared,
    id: `${id}-${suffix}`,
    setups: "all",
    law: law(cite, key),
    steps: steps.map((text) => ({ text })),
  }));

const ORDER = [
  "Florida sets the order: interest, late fee, collection costs, then the dues.",
  "It holds whatever is written on the payment.",
  "A small amount left on your dues is usually this.",
];
const LATE = [
  "Your documents must allow a late fee.",
  "The most is $25 or 5% of the late installment, whichever is more.",
  "Interest is simple, up to 18% a year.",
];
const VOTE = "Owners vote before reserves are used for something else.";
/** Track T's transfer asks for "Date of the vote" and "Meeting and result" (FundTransfers.vue). */
const MEETING = "Add the date of the vote, the meeting and the result to the transfer.";
const LEND = "Lending from reserves: ask your association's attorney first.";
const SAY = "Say what the money is for in the notice to owners.";
const ONLY = "Use it only for that.";

export const FLORIDA_GUIDES: readonly Guide[] = [
  ...pair(
    "fl-order",
    { title: "Why a payment went to interest first", summary: "Florida sets the order a payment is applied in.", screens: ["receivables", "owner-account"], audience: EVERYONE },
    ["718.116(3)", ORDER],
    ["720.3085(3)(b)", ORDER],
  ),
  ...pair(
    "fl-late",
    { title: "Late fees and interest", summary: "What Florida lets you charge on a late bill.", screens: ["dues"], audience: ["admin", "treasurer", "manager"] },
    ["718.116(3)", LATE],
    ["720.3085(3)", LATE],
  ),
  ...pair(
    "fl-reserves",
    { title: "Using reserve money", summary: "Reserves stay put unless owners vote.", screens: ["transfers", "funds"], audience: BOARD },
    ["718.112(2)(f)", [VOTE, MEETING, "Structural reserves can't be used for anything else.", LEND]],
    ["720.303(6)", [VOTE, MEETING, LEND]],
  ),
  ...pair(
    "fl-assessment",
    { title: "Special assessments", summary: "Say what it is for, and use it only for that.", screens: ["funds", "payments"], audience: BOARD },
    ["718.116(10)", [SAY, ONLY, "When the work is done, the board returns what's left or credits it."]],
    ["720.303(2)(c)", [SAY, ONLY, "If money is left when the work is done, ask your association's attorney."]],
  ),
  {
    id: "fl-separate",
    title: "Keeping money apart",
    summary: "The association's money stays in its own name.",
    screens: ["funds", "bank-setup"],
    audience: ["admin", "treasurer", "manager"],
    setups: "all",
    law: law("718.111(14)", "fl_718"),
    steps: [
      { text: "Keep funds in the association's name, never mixed with a manager's or another association's." },
      { text: "Reserves may share an account only to invest, and are still tracked on their own." },
    ],
  },
];
