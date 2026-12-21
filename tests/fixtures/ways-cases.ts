/** Three communities for ways-to-pay renders: one Zelle address, one per fund, and none. */
import type { HouseholdRows } from "#core/shared/payments/household";

const account = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: "Operating account",
  is_default: false,
  status: "active",
  zelle_address: "dues@example.org",
  zelle_name: "Lenox Plaza Association",
  check_payee: "Lenox Plaza Association",
  check_address: "100 Sample Street\nMiami Beach, FL 33139",
  ...over,
});

const org = (methods: Record<string, boolean>) => ({
  slug: "lenox",
  state: "FL",
  payment_setup: "hoa_connect",
  payment_options: { v: 1, methods: { zelle: false, check: false, bill_pay: false, online: true, quickbooks_link: false, external: false, ...methods } },
  stripe_connect_account_id: "acct_test",
  connect_charges_enabled: true,
  allocation_order: "due_date_then_type",
});

const charge = (id: string, amount: string, fund: string, title: string) => ({
  id, title, status: "active", request_type: "assessment", amount, amount_paid: "0", due_date: "2027-01-01", fund, unit: "u1",
});

const base = {
  funds: [
    { id: "op", name: "Operating", kind: "operating", pay_to: null as string | null },
    { id: "roof-fund", name: "Roof assessment", kind: "special", pay_to: null as string | null },
  ],
  charges: [charge("dues", "350.00", "op", "January dues"), charge("roof", "150.00", "roof-fund", "Roof assessment")],
  units: [{ id: "u1", label: "Unit 4B", home: true }],
  order: "due_date_then_type" as const,
};

export const WAYS_CASES = {
  one: { ...base, org: org({ zelle: true, check: true }), payTo: [account("a", { is_default: true })] },
  perFund: {
    ...base,
    org: org({ zelle: true }),
    funds: [base.funds[0]!, { ...base.funds[1]!, pay_to: "b" }],
    payTo: [account("a", { is_default: true }), account("b", { zelle_address: "roof@example.org", zelle_name: "Lenox Plaza Roof" })],
  },
  none: { ...base, org: org({}), payTo: [] as Record<string, unknown>[] },
} satisfies Record<string, HouseholdRows>;

export const waysCase = (name: keyof typeof WAYS_CASES): HouseholdRows => WAYS_CASES[name];
