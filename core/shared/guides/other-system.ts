/** Another system sends the bills (docs/spec-guides.md §6, setup D). */
import type { Guide } from "./types";

const WAYS = { label: "Open Ways to Pay", path: "/admin/ways-to-pay" };

export const OTHER_SYSTEM_GUIDES: readonly Guide[] = [
  {
    id: "other-system",
    title: "When another system sends the bills",
    summary: "{system} bills your members. HOA Connect shows the balances.",
    screens: ["ways-to-pay", "payments", "receivables", "dues", "opening", "go-live"],
    audience: ["admin", "treasurer", "manager"],
    setups: ["D"],
    steps: [
      { text: "{system} sends the bills and takes the payments." },
      { text: "Add its link so owners know where to pay.", link: WAYS },
      { text: "Bring in balances from a file so owners and the board can see them." },
      { text: "HOA Connect doesn't bill, remind or charge late fees here." },
    ],
  },
  {
    id: "import-balances",
    title: "Bringing in balances",
    summary: "A file with the unit, the balance and the date.",
    screens: ["receivables", "payments", "reports", "bookkeeping", "bank"],
    audience: ["admin", "bookkeeper"],
    setups: ["D"],
    steps: [
      { text: "Ask for a file with the unit, the balance and the date." },
      { text: "Check the preview. Lines we can't read are listed and left out.", link: WAYS },
      { text: "Bring in a new file whenever you like. The latest date shows." },
    ],
  },
];
