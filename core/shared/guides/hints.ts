/** One line beside a control, dismissed for good (docs/spec-guides.md §3.2, §6). */
import type { GuideContext, Hint } from "./types";

const MONEY_STAFF = ["admin", "treasurer", "manager"] as const;
const quickbooks = (ctx: GuideContext) => ctx.quickbooksPush;

export const HINTS: readonly Hint[] = [
  { id: "pay-to-fund", text: "Only pick funds here if they have their own bank account.", audience: ["admin"], setups: "all" },
  { id: "zelle-qr", text: "Use the code from your bank's app. We show it as it is.", audience: ["admin"], setups: "all" },
  { id: "zelle-name", text: "Write the name your bank shows, so members know it's you.", audience: ["admin"], setups: "all" },
  { id: "methods-live", text: "A way to pay shows to members once its details are filled in.", audience: ["admin", "manager"], setups: "all" },
  { id: "fee-payer", text: "This is only for online payments. Zelle and checks have no fee.", audience: ["admin", "manager"], setups: ["A", "B", "C"] },
  { id: "suggested-home", text: "We matched this by name, unit or a notice. Check it before you record it.", audience: MONEY_STAFF, setups: ["A", "B", "C"] },
  { id: "split-funds", text: "One payment can cover two funds. The money still sits in one account.", audience: MONEY_STAFF, setups: ["A", "B", "C"] },
  { id: "notice-stale", text: "It's been 10 days. Ask the owner, or look for the amount in the bank.", audience: MONEY_STAFF, setups: ["A", "B", "C"] },
  { id: "transfer-bank", text: "Now move the money at your bank, then mark it done.", audience: ["treasurer", "manager", "board"], setups: "all" },
  { id: "qb-clearing", text: "Ask your bookkeeper for an account that holds online payments until Stripe pays out.", audience: ["admin", "manager", "bookkeeper"], setups: ["B", "C"], needs: quickbooks },
  { id: "qb-start", text: "Bills from before this day aren't sent. Your bookkeeper enters those balances.", audience: ["admin", "manager", "bookkeeper"], setups: ["B", "C"], needs: quickbooks },
  { id: "qb-recorder", text: "Whoever records them is the only one who should enter them.", audience: ["admin", "manager", "bookkeeper"], setups: ["B", "C"], needs: quickbooks },
  { id: "owner-memo", text: "Put this in the memo so your payment goes to the right account.", audience: ["owner"], setups: ["A", "B", "C"] },
  { id: "owner-sent", text: "This lets the board know. Your balance changes when the money is recorded.", audience: ["owner"], setups: ["A", "B", "C"] },
];

export const HINT_IDS: readonly string[] = HINTS.map((h) => h.id);
export const hintById = (id: string): Hint | undefined => HINTS.find((h) => h.id === id);

export const HINTS_AT_ONCE = 2;
