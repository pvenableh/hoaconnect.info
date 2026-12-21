/**
 * Which ways a community takes money, and which of the four setups it runs
 * (docs/spec-payment-options.md §3.1). Pure.
 */
import type { PayToAccount } from "./pay-to";
import { payToOfFund } from "./pay-to";

export type PaymentSetup = "hoa_connect" | "quickbooks_app_bills" | "quickbooks_bookkeeper_bills" | "other_system";
export type PayMethodKey = "zelle" | "check" | "bill_pay" | "online" | "quickbooks_link" | "external";
export type OfflineRecorder = "app" | "bookkeeper";

export const PAYMENT_SETUPS: readonly PaymentSetup[] = ["hoa_connect", "quickbooks_app_bills", "quickbooks_bookkeeper_bills", "other_system"];
export const PAY_METHODS: readonly PayMethodKey[] = ["zelle", "check", "bill_pay", "online", "quickbooks_link", "external"];

export const SETUP_NAMES: Readonly<Record<PaymentSetup, string>> = {
  hoa_connect: "HOA Connect only",
  quickbooks_app_bills: "QuickBooks with HOA Connect billing",
  quickbooks_bookkeeper_bills: "QuickBooks with bookkeeper billing",
  other_system: "Another system",
};

export const METHOD_NAMES: Readonly<Record<PayMethodKey, string>> = {
  zelle: "Zelle",
  check: "Checks",
  bill_pay: "Bank bill pay",
  online: "Online payments",
  quickbooks_link: "QuickBooks invoice link",
  external: "Another payment site",
};

export interface ExternalPayment {
  label: string;
  url: string | null;
  instructions: string | null;
}

export interface PaymentOptions {
  v: 1;
  methods: Record<PayMethodKey, boolean>;
  /** A lockbox or a management company's portal. */
  external: ExternalPayment | null;
  /** Who records Zelle, checks and cash, for a community that uses QuickBooks. */
  offline_recorder: OfflineRecorder;
  set_at: string | null;
  set_by: string | null;
}

export const LABEL_MAX = 60;
export const URL_MAX = 300;
export const INSTRUCTIONS_MAX = 600;

/** Null options keep today's behaviour: online only. */
export const defaultOptions = (): PaymentOptions => ({
  v: 1,
  methods: { zelle: false, check: false, bill_pay: false, online: true, quickbooks_link: false, external: false },
  external: null,
  offline_recorder: "app",
  set_at: null,
  set_by: null,
});

const obj = (v: unknown): Record<string, unknown> | null => {
  let o: unknown = v;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A link members are sent to: `https:` only. */
export function cleanUrl(v: unknown): string | null {
  const s = text(v);
  if (!s || s.length > URL_MAX) return null;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

export function sanitizePaymentOptions(raw: unknown): { ok: true; value: PaymentOptions } | { ok: false; error: string } {
  const o = obj(raw);
  if (!o) return { ok: false, error: "Check the form." };
  const base = defaultOptions();
  const methods = obj(o.methods) ?? {};
  for (const k of PAY_METHODS) {
    if (methods[k] === undefined) continue;
    if (typeof methods[k] !== "boolean") return { ok: false, error: "Check the form." };
    base.methods[k] = methods[k] as boolean;
  }
  const ext = obj(o.external);
  if (ext) {
    const label = text(ext.label);
    const instructions = text(ext.instructions);
    if (label.length > LABEL_MAX) return { ok: false, error: `Keep the name to ${LABEL_MAX} characters.` };
    if (instructions.length > INSTRUCTIONS_MAX) return { ok: false, error: `Keep the instructions to ${INSTRUCTIONS_MAX} characters.` };
    let url: string | null = null;
    if (text(ext.url)) {
      url = cleanUrl(ext.url);
      if (!url) return { ok: false, error: "The link must start with https://." };
    }
    if (label || url || instructions) base.external = { label: label || "Payment site", url, instructions: instructions || null };
  }
  if (o.offline_recorder !== undefined) {
    if (o.offline_recorder !== "app" && o.offline_recorder !== "bookkeeper") return { ok: false, error: "Check the form." };
    base.offline_recorder = o.offline_recorder;
  }
  base.set_at = typeof o.set_at === "string" ? o.set_at : null;
  base.set_by = typeof o.set_by === "string" ? o.set_by : null;
  return { ok: true, value: base };
}

export function paymentOptionsOf(org: { payment_options?: unknown } | null | undefined): PaymentOptions {
  if (org?.payment_options == null) return defaultOptions();
  const r = sanitizePaymentOptions(org.payment_options);
  return r.ok ? r.value : defaultOptions();
}

export function setupOf(org: { payment_setup?: unknown } | null | undefined): { setup: PaymentSetup; chosen: boolean } {
  const s = org?.payment_setup;
  const chosen = typeof s === "string" && (PAYMENT_SETUPS as readonly string[]).includes(s);
  return { setup: chosen ? (s as PaymentSetup) : "hoa_connect", chosen };
}

export interface SetupAnswers {
  books: "hoa_connect" | "quickbooks" | "other";
  bills: "hoa_connect" | "bookkeeper" | "other";
  paysToday: PayMethodKey[];
}

export function setupFromAnswers(a: SetupAnswers): PaymentSetup {
  if (a.books === "hoa_connect") return "hoa_connect";
  if (a.books === "other" || a.bills === "other") return "other_system";
  return a.bills === "bookkeeper" ? "quickbooks_bookkeeper_bills" : "quickbooks_app_bills";
}

const PRESETS: Readonly<Record<PaymentSetup, Record<PayMethodKey, boolean | "never">>> = {
  hoa_connect: { zelle: true, check: true, bill_pay: false, online: true, quickbooks_link: "never", external: false },
  quickbooks_app_bills: { zelle: true, check: true, bill_pay: false, online: true, quickbooks_link: false, external: false },
  quickbooks_bookkeeper_bills: { zelle: true, check: true, bill_pay: false, online: false, quickbooks_link: true, external: false },
  other_system: { zelle: false, check: false, bill_pay: false, online: "never", quickbooks_link: "never", external: true },
};

/** The preset of a setup, then what members pay with today switched on too. */
export function presetFor(setup: PaymentSetup, paysToday: readonly PayMethodKey[] = []): Pick<PaymentOptions, "methods" | "offline_recorder"> {
  const preset = PRESETS[setup];
  const methods = Object.fromEntries(
    PAY_METHODS.map((k) => [k, preset[k] === "never" ? false : preset[k] === true || paysToday.includes(k)]),
  ) as Record<PayMethodKey, boolean>;
  return { methods, offline_recorder: "app" };
}

export interface MethodInput {
  options: PaymentOptions;
  /** Active pay-to accounts. */
  payTo: readonly PayToAccount[];
  /** Open funds. */
  funds: ReadonlyArray<{ id: string; name: string; pay_to?: string | null }>;
  onlineReady: boolean;
  /** Null: not known, so the link is not live. */
  quickbooksPayments: boolean | null;
}

type Detail = "zelle" | "check";

/** The first open fund whose pay-to account lacks the detail, or "" when there is no account at all; null when complete. */
function lacking(input: MethodInput, has: (a: PayToAccount) => boolean): string | null {
  const funds = input.funds.length ? input.funds : [{ id: "", name: "", pay_to: null }];
  for (const f of funds) {
    const account = payToOfFund(f, input.payTo);
    if (!account) return "";
    if (!has(account)) return f.name;
  }
  return null;
}

const HAS: Record<Detail, (a: PayToAccount) => boolean> = {
  zelle: (a) => !!a.zelle_address?.trim(),
  check: (a) => !!a.check_payee?.trim() && !!(a.check_address?.trim() || a.check_dropbox?.trim()),
};

/** What is missing before a method that is on can be shown to members, one sentence each. */
export function methodProblems(input: MethodInput): Partial<Record<PayMethodKey, string>> {
  const out: Partial<Record<PayMethodKey, string>> = {};
  const on = input.options.methods;
  const fundWords = (name: string) => (name && input.funds.length > 1 ? ` for ${name}` : "");
  if (on.zelle) {
    const f = lacking(input, HAS.zelle);
    if (f !== null) out.zelle = `Add a Zelle address${fundWords(f)}.`;
  }
  for (const k of ["check", "bill_pay"] as const) {
    if (!on[k]) continue;
    const f = lacking(input, HAS.check);
    if (f !== null) out[k] = `Add who checks are made out to and an address or a drop box${fundWords(f)}.`;
  }
  if (on.online && !input.onlineReady) out.online = "Connect payouts first.";
  if (on.quickbooks_link && input.quickbooksPayments !== true) out.quickbooks_link = "Connect QuickBooks and turn on QuickBooks Payments there.";
  if (on.external && !(input.options.external?.url || input.options.external?.instructions)) out.external = "Add a link or instructions.";
  return out;
}

/** The methods members are shown: on and complete. */
export function liveMethods(input: MethodInput): PayMethodKey[] {
  const problems = methodProblems(input);
  return PAY_METHODS.filter((k) => input.options.methods[k] && !problems[k]);
}
