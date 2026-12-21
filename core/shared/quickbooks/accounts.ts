/**
 * Where things post in QuickBooks, one question per role in words
 * (docs/spec-quickbooks-push.md §2.3). Pure.
 */
import type { AccountRole } from "./push-words";

export interface QboOption { id: string; name: string; type?: string; active?: boolean }
export interface MapRow { role: AccountRole; fundId: string | null; requestType: string | null; qboId: string; qboName?: string | null }
export interface AccountQuestion {
  /** `<role>:<fund or any>` */
  key: string;
  role: AccountRole;
  fundId: string | null;
  label: string;
  required: boolean;
  options: Array<{ id: string; name: string }>;
  value: string | null;
  /** Chosen for the admin when nothing is saved: a matching name, or the only choice. */
  suggestion: string | null;
}

export interface AccountInput {
  mode: "app_leads" | "quickbooks_leads";
  tracking: { classes?: boolean; locations?: boolean } | null;
  funds: ReadonlyArray<{ id: string; name: string }>;
  accounts: readonly QboOption[];
  items: readonly QboOption[];
  classes: readonly QboOption[];
  departments: readonly QboOption[];
  map: readonly MapRow[];
}

const ACCOUNT_TYPES: Partial<Record<AccountRole, readonly string[]>> = {
  receivable: ["Accounts Receivable"],
  clearing: ["Bank", "Other Current Asset"],
  fee: ["Expense"],
  bank: ["Bank"],
  undeposited: ["Bank", "Other Current Asset"],
};

const HINTS: Partial<Record<AccountRole, RegExp>> = { clearing: /clearing|stripe/i, fee: /fee|processing|merchant/i, receivable: /receivable/i, undeposited: /undeposited/i, credit_item: /credit|waiv/i };

const QUESTIONS: Partial<Record<AccountRole, (fund: string) => string>> = {
  clearing: () => "Where should online payments wait until Stripe pays out?",
  fee: () => "Which expense account takes processing fees?",
  receivable: () => "Which account holds what owners owe?",
  undeposited: () => "Where do checks and cash wait to be deposited? Leave empty for Undeposited Funds.",
  credit_item: () => "Which item should credits use?",
  bank: (f) => `Which bank account is ${f}?`,
  item: (f) => `Which item should ${f} invoices use?`,
  class: (f) => `Which class is ${f}?`,
  location: (f) => `Which location is ${f}?`,
};

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== "fund" && w !== "account");

function suggest(role: AccountRole, fundName: string, options: ReadonlyArray<{ id: string; name: string }>): string | null {
  if (options.length === 1) return options[0]!.id;
  const hint = HINTS[role];
  if (hint) return options.find((o) => hint.test(o.name))?.id ?? null;
  const want = words(fundName);
  return options.find((o) => want.some((w) => o.name.toLowerCase().includes(w)))?.id ?? null;
}

/** The roles this community needs, in the order asked. */
export function accountQuestions(i: AccountInput): AccountQuestion[] {
  const out: AccountQuestion[] = [];
  const optionsFor = (role: AccountRole) => {
    const list =
      role === "item" || role === "credit_item" ? i.items : role === "class" ? i.classes : role === "location" ? i.departments : i.accounts.filter((a) => ACCOUNT_TYPES[role]?.includes(a.type ?? ""));
    return list.filter((o) => o.active !== false).map((o) => ({ id: o.id, name: o.name }));
  };
  const ask = (role: AccountRole, required: boolean, fund?: { id: string; name: string }) => {
    const options = optionsFor(role);
    const value = i.map.find((m) => m.role === role && (m.fundId ?? null) === (fund?.id ?? null) && !m.requestType)?.qboId ?? null;
    out.push({
      key: `${role}:${fund?.id ?? "any"}`,
      role,
      fundId: fund?.id ?? null,
      label: QUESTIONS[role]!(fund?.name ?? ""),
      required,
      options,
      value,
      suggestion: value ? null : role === "undeposited" ? null : suggest(role, fund?.name ?? "", options),
    });
  };
  ask("clearing", true);
  for (const f of i.funds) ask("bank", true, f);
  ask("fee", true);
  ask("receivable", true);
  ask("undeposited", false);
  if (i.mode === "app_leads") {
    for (const f of i.funds) ask("item", true, f);
    ask("credit_item", true);
  }
  if (i.tracking?.classes) for (const f of i.funds) ask("class", false, f);
  if (i.tracking?.locations) for (const f of i.funds) ask("location", false, f);
  return out;
}

/** "Ask your bookkeeper": the questions as text to copy. */
export const questionsAsText = (qs: readonly AccountQuestion[]): string =>
  ["For QuickBooks, please tell us:", ...qs.map((q, n) => `${n + 1}. ${q.label}`)].join("\n");
