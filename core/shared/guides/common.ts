/** Guides every setup has (docs/spec-guides.md §6, "Common"). */
import type { Guide } from "./types";

const WAYS = { label: "Open Ways to Pay", path: "/admin/ways-to-pay" };

export const COMMON_GUIDES: readonly Guide[] = [
  {
    id: "choose-setup",
    title: "How should our community take payments?",
    summary: "Answer three questions and we set up the ways that fit.",
    screens: ["ways-to-pay", "payment-setup"],
    audience: ["admin"],
    setups: "all",
    steps: [
      { text: "Say who keeps the books, who sends the bills and how members pay today.", link: WAYS },
      { text: "We switch on the ways that fit and show what a member will see." },
      { text: "Fill in what's missing: a Zelle address, who checks are made out to." },
      { text: "You can change it later. Past records are never rewritten." },
    ],
  },
  {
    id: "pay-to-accounts",
    title: "Where members' money is sent",
    summary: "One Zelle address and check address per bank account.",
    screens: ["ways-to-pay", "funds"],
    audience: ["admin"],
    setups: "all",
    steps: [
      { text: "Add the account's Zelle address and check address once.", link: WAYS },
      { text: "Every fund uses it unless you pick another account for that fund." },
      { text: "Members only see these details when they owe something payable there." },
      { text: "Only an admin can change them, and each change is recorded for the board." },
    ],
  },
  {
    id: "funds-and-accounts",
    title: "Funds and bank accounts",
    summary: "A fund says what money is for. A bank account says where it is.",
    screens: ["funds", "transfers", "bank", "bank-setup"],
    audience: ["admin", "treasurer", "manager"],
    setups: "all",
    steps: [
      { text: "A fund says what money is for. A bank account says where it is." },
      { text: "The simplest way is one bank account for each fund.", link: { label: "Open Funds", path: "/admin/settings/funds" } },
      { text: "If a payment for two funds lands in one account, the app shows what one account holds for the other." },
    ],
  },
  {
    id: "move-money",
    title: "Moving money between funds",
    summary: "Propose it, get it approved, then move it at your bank.",
    screens: ["transfers"],
    audience: ["treasurer", "manager", "board"],
    setups: "all",
    steps: [
      { text: "Propose the transfer and say why." },
      { text: "Someone else on the board approves it." },
      { text: "Move the money at your bank. HOA Connect never moves it for you." },
      { text: "Mark it done, or let the bank feed find it." },
    ],
  },
  {
    id: "who-can-do-what",
    title: "Who can do what",
    summary: "Who records money, who approves it and what owners see.",
    screens: ["money-approvals", "receivables", "payments"],
    audience: ["admin", "treasurer", "board", "manager"],
    setups: "all",
    steps: [
      { text: "A manager records payments and matches deposits." },
      { text: "Waivers, credits, refunds and transfers need the board.", link: { label: "Open Approvals", path: "/approvals" } },
      { text: "The person who asks can't be the one who approves." },
      { text: "Owners see only their own account." },
    ],
  },
  {
    id: "several-communities",
    title: "Running several communities",
    summary: "Each community stays separate. One list shows what is waiting.",
    screens: ["communities"],
    audience: ["manager", "admin"],
    setups: "all",
    steps: [
      { text: "Each community keeps its own bank accounts, Zelle details and books." },
      { text: "This list shows what is waiting in each. Open a row to work there." },
      { text: "Copying a setup copies choices, never account details." },
    ],
  },
  {
    id: "change-setup",
    title: "Changing how we take payments",
    summary: "Pick the new setup and the day it starts.",
    screens: ["ways-to-pay", "opening"],
    audience: ["admin"],
    setups: "all",
    steps: [
      { text: "Pick the new setup and the day it starts.", link: WAYS },
      { text: "Check each household's balance on that day." },
      { text: "Only the difference is added to the books; nothing from before is changed." },
      { text: "Read what changes for members before you apply it." },
    ],
  },
  {
    id: "bank-history",
    title: "Bring in your bank history",
    summary: "Download your bank's files, upload them, and answer once for each name.",
    screens: ["past-years"],
    audience: ["admin", "treasurer", "manager"],
    setups: "all",
    steps: [
      { text: "In Chase, open each account and download its activity as a CSV file, with the longest date range offered." },
      { text: "Banks give about two years. For older years, upload the PDF statements." },
      { text: "Past Years needs the Collect or Track level and a start date for your books. A saved draft is enough." },
      { text: "Add each account and its fund, upload its file, then confirm the transfers between your accounts." },
      { text: "Answer once for each name. Rows with no name stay unanswered; your deposit slips say who paid." },
      { text: "A loan payment is an expense, category Other, with the lender as vendor. Rows already uploaded are skipped." },
    ],
  },
];
