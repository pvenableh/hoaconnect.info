/** What an owner reads (docs/spec-guides.md §6, "Owners"). */
import type { Guide } from "./types";

export const OWNER_GUIDES: readonly Guide[] = [
  {
    id: "owner-pay",
    title: "Paying your bill",
    summary: "Ways with no fee come first.",
    screens: ["owner-pay"],
    audience: ["owner"],
    setups: ["A", "B", "C"],
    steps: [
      { text: "Pick a way to pay. Ways with no fee come first." },
      { text: "For Zelle or a check, copy the address and put your unit in the memo." },
      { text: "Then tap I've Sent It so the board knows." },
      { text: "Your balance changes when the payment is recorded." },
    ],
  },
  {
    id: "owner-account",
    title: "Reading your account",
    summary: "What's left to pay, then your bills and payments.",
    screens: ["owner-account"],
    audience: ["owner"],
    setups: ["A", "B", "C"],
    steps: [
      { text: "The top line is what's left to pay." },
      { text: "Below are your bills and payments by date." },
      { text: "A bank payment takes a few days to finish." },
    ],
  },
  {
    id: "owner-external",
    title: "Paying your bill",
    summary: "{system} sends your bill and takes your payment.",
    screens: ["owner-pay", "owner-account"],
    audience: ["owner"],
    setups: ["D"],
    steps: [
      { text: "{system} sends your bill and takes your payment." },
      { text: "The balance here is a copy from the date shown." },
      { text: "Ask {system} about a payment you don't see." },
    ],
  },
];
