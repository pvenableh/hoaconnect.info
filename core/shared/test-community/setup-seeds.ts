/**
 * One test community per payment setup (docs/plan-payment-options.md F.1):
 * A (HOA Connect only), B (QuickBooks, we bill), C (QuickBooks, the bookkeeper
 * bills) and D (another system), for the setup walks. `scripts/seed-payment-setups.ts`
 * runs it.
 *
 * Create-only: a row that is already there is left as it is, so a second run
 * writes nothing and keeps whatever a walk changed. The same six sign-ins
 * belong to all four, which also gives the manager four communities.
 *
 * Every address is on example.com (reserved, no mail server), every community is
 * in payments test mode, and nothing here sends email. No Stripe account and no
 * QuickBooks link are made: the walks connect the sample company themselves.
 */
import { FINANCE_LEVEL_KEY } from "../finance/levels";
import { pickerToFields, type LawKind } from "../law/governing-law";
import { presetFor, type PaymentOptions, type PaymentSetup } from "../payments/options";
import { presetFor as grantPreset } from "../transition/grants";
import { addDays, makeDx, TEST_MAIL_DOMAIN, type SeedCtx } from "./seed";

export type SetupPersonKey = "admin" | "treasurer" | "president" | "manager" | "bookkeeper" | "owner";

export interface SetupPerson {
  key: SetupPersonKey;
  first: string;
  last: string;
  email: string;
  role: "HOA Member" | "HOA Admin" | "Property Manager";
  seat?: "treasurer" | "president";
  grants?: Record<string, boolean>;
  unit?: string;
}

const mail = (key: string) => `setups-${key}@${TEST_MAIL_DOMAIN}`;

export const SETUP_PEOPLE: readonly SetupPerson[] = [
  { key: "admin", first: "Ada", last: "Setupadmin", email: mail("admin"), role: "HOA Admin" },
  { key: "treasurer", first: "Theo", last: "Setuptreasurer", email: mail("treasurer"), role: "HOA Member", seat: "treasurer" },
  { key: "president", first: "Pia", last: "Setuppresident", email: mail("president"), role: "HOA Member", seat: "president" },
  // Full service, plus the three grants no preset turns on with it.
  { key: "manager", first: "Mel", last: "Setupmanager", email: mail("manager"), role: "Property Manager", grants: { ...grantPreset("full_service")!.grants, billing: true, quickbooks: true } },
  { key: "bookkeeper", first: "Bo", last: "Setupbooks", email: mail("bookkeeper"), role: "Property Manager", grants: { ...grantPreset("bookkeeper")!.grants } },
  { key: "owner", first: "Orla", last: "Setupowner", email: mail("owner"), role: "HOA Member", unit: "101" },
];

export const SETUP_UNITS = ["101", "102", "103"] as const;

export interface SetupCommunity {
  letter: "A" | "B" | "C" | "D";
  slug: string;
  name: string;
  setup: PaymentSetup;
  /** 718 or 720, so both sets of Florida rules get walked. */
  kind: LawKind;
  /** The reserve has its own Zelle address, so the bill shows two lines. */
  reservePayTo: boolean;
  /** HOA Connect creates the charges (A and B); otherwise they arrive from elsewhere. */
  billsHere: boolean;
}

export const SETUP_COMMUNITIES: readonly SetupCommunity[] = [
  { letter: "A", slug: "payments-setup-a", name: "Setup A Test Condo", setup: "hoa_connect", kind: "condominium", reservePayTo: false, billsHere: true },
  { letter: "B", slug: "payments-setup-b", name: "Setup B Test HOA", setup: "quickbooks_app_bills", kind: "hoa", reservePayTo: true, billsHere: true },
  { letter: "C", slug: "payments-setup-c", name: "Setup C Test Condo", setup: "quickbooks_bookkeeper_bills", kind: "condominium", reservePayTo: false, billsHere: false },
  { letter: "D", slug: "payments-setup-d", name: "Setup D Test HOA", setup: "other_system", kind: "hoa", reservePayTo: false, billsHere: false },
];

export const SETUP_CHARGES = [
  { title: "Monthly dues (test)", type: "monthly_dues", amount: 350, inDays: 14, units: ["101"] },
  { title: "Roof assessment (test)", type: "assessment", amount: 150, inDays: 30, units: ["101"] },
] as const;

export function setupOptions(setup: PaymentSetup): PaymentOptions {
  return {
    v: 1,
    ...presetFor(setup),
    external: setup === "other_system" ? { label: "Test payment site", url: "https://example.com/pay", instructions: "Test community: nothing here is real." } : null,
    set_at: null,
    set_by: null,
  };
}

export interface SetupSeedOptions {
  /** Password for a sign-in that does not exist yet; null on a dry run. */
  passwordFor: (key: SetupPersonKey) => string | null;
  /** Today in Miami, YYYY-MM-DD. */
  today: string;
}

export interface SetupSeedResult {
  /** Rows created (or, on a dry run, that would be). */
  created: number;
  orgIds: Record<string, string>;
  /** Sign-ins made by this run. */
  newUsers: SetupPersonKey[];
}

const DRY = "DRY";

export async function seedSetupCommunities(ctx: SeedCtx, opts: SetupSeedOptions): Promise<SetupSeedResult> {
  const { dx, read, write } = makeDx(ctx);
  let created = 0;
  const newUsers: SetupPersonKey[] = [];

  /** The id of the first row matching `match`; otherwise create `match` + `body`. */
  async function ensure(label: string, collection: string, match: Record<string, string>, body: Record<string, unknown> = {}): Promise<string> {
    // A parent a dry run has not made cannot be searched by.
    if (!Object.values(match).includes(DRY)) {
      const filter = Object.fromEntries(Object.entries(match).map(([k, v]) => [k, { _eq: v }]));
      const found = (await read(collection, { filter, fields: "id", limit: 1 }))[0];
      if (found) return found.id as string;
    }
    created++;
    return (await write(label, "POST", `/items/${collection}`, { ...match, ...body }))?.data?.id as string;
  }

  const roles = (await dx("/roles?fields=id,name&limit=100"))?.data ?? [];
  const roleId = (name: string): string => {
    const id = roles.find((r: any) => r.name === name)?.id as string | undefined;
    if (!id) throw new Error(`Role not found: ${name}`);
    return id;
  };

  // Every community is checked before any row is written.
  const existing = new Map<string, any>();
  for (const c of SETUP_COMMUNITIES) {
    const org = (await read("hoa_organizations", { filter: { slug: { _eq: c.slug } }, fields: "id,is_demo,payments_test_mode", limit: 1 }))[0];
    if (org && (org.is_demo || org.payments_test_mode !== true)) throw new Error(`/${c.slug} exists and is not a payments test community: refusing to touch it.`);
    if (org) existing.set(c.slug, org);
  }

  const users = {} as Record<SetupPersonKey, string>;
  for (const p of SETUP_PEOPLE) {
    const found = (await dx(`/users?filter=${encodeURIComponent(JSON.stringify({ email: { _eq: p.email } }))}&fields=id&limit=1`))?.data?.[0];
    if (found) {
      users[p.key] = found.id;
      continue;
    }
    created++;
    newUsers.push(p.key);
    users[p.key] = (await write(`user ${p.email}`, "POST", "/users", {
      email: p.email, password: opts.passwordFor(p.key) ?? undefined, first_name: p.first, last_name: p.last, role: roleId(p.role), status: "active",
    }))?.data?.id;
  }

  const orgIds: Record<string, string> = {};
  for (const c of SETUP_COMMUNITIES) {
    ctx.log(`\nSetup ${c.letter}: /${c.slug}`);
    let orgId: string = existing.get(c.slug)?.id;
    if (!orgId) {
      const law = pickerToFields({ state: "FL", kind: c.kind });
      if (law.ok === false) throw new Error(`Florida ${c.kind}: ${law.reason}`);
      created++;
      orgId = (await write(`community ${c.name} in payments test mode`, "POST", "/items/hoa_organizations", {
        name: c.name,
        slug: c.slug,
        status: "active",
        city: "Miami Beach",
        ...law.fields,
        timezone: "America/New_York",
        is_free_account: true,
        subscription_status: "active",
        payments_test_mode: true,
        modules: {
          feed: true, announcements: true, meetings: true, polls: true, requests: true, moderation: true, documents: true, rules: true,
          directory: true, payments: true, expenses: true, email: true, board: true, responsibilities: true,
          // The top finance level: Funds, Transfers, the bank feed and QuickBooks are off below it.
          [FINANCE_LEVEL_KEY]: "track",
        },
        payment_setup: c.setup,
        payment_options: setupOptions(c.setup),
      }))?.data?.id;
    }
    orgIds[c.slug] = orgId;

    // Where offline money is sent. Another system takes its own.
    let reservePayTo: string | null = null;
    if (c.setup !== "other_system") {
      const account = (name: string, address: string, isDefault: boolean, sort: number) =>
        ensure(`pay-to account: ${name}`, "pay_to_accounts", { organization: orgId, name }, {
          is_default: isDefault,
          zelle_address: address,
          zelle_name: c.name,
          check_payee: c.name,
          check_address: "1 Test Lane\nMiami Beach, FL 33139",
          status: "active",
          sort,
        });
      await account("Operating account", `dues-${c.letter.toLowerCase()}@${TEST_MAIL_DOMAIN}`, true, 0);
      if (c.reservePayTo) reservePayTo = await account("Reserve account", `reserve-${c.letter.toLowerCase()}@${TEST_MAIL_DOMAIN}`, false, 1);
    }

    for (const [sort, f] of [{ kind: "operating", name: "Operating", opening: 5000 }, { kind: "reserve", name: "Reserve", opening: 12000 }].entries()) {
      await ensure(`fund ${f.name}`, "finance_funds", { organization: orgId, kind: f.kind }, {
        name: f.name, status: "active", owner_visible: true, sort,
        opening_balance: f.opening, opening_balance_date: addDays(opts.today, -60),
        ...(f.kind === "reserve" && reservePayTo ? { pay_to: reservePayTo } : {}),
      });
    }

    const units: Record<string, string> = {};
    for (const n of SETUP_UNITS) units[n] = await ensure(`unit ${n}`, "hoa_units", { organization: orgId, unit_number: n }, { status: "active", occupancy: "owner" });

    const members = {} as Record<SetupPersonKey, string>;
    for (const p of SETUP_PEOPLE) {
      members[p.key] = await ensure(`member ${p.first} ${p.last} (${p.key})`, "hoa_members", { organization: orgId, email: p.email }, {
        user: users[p.key],
        role: roleId(p.role),
        first_name: p.first,
        last_name: p.last,
        member_type: p.role === "Property Manager" ? null : "owner",
        status: "active",
        ...(p.grants ? { is_manager: true, manager_title: p.key === "bookkeeper" ? "Bookkeeper" : "Property Manager", manager_permissions: p.grants } : {}),
      });
      if (p.seat) {
        await ensure(`${p.seat} board seat`, "hoa_board_members", { hoa_member: members[p.key], title: p.seat }, { status: "published", term_start: "2025-01-01" });
      }
      if (p.unit) {
        await ensure(`${p.key} ↔ unit ${p.unit}`, "hoa_member_units", { member_id: members[p.key], unit_id: units[p.unit]! }, {
          status: "published", member_type: "owner", ownership_percentage: 100, is_primary_unit: true, can_vote: true, can_manage_billing: true, start_date: "2025-01-01",
        });
      }
    }

    if (!c.billsHere) continue;
    for (const charge of SETUP_CHARGES) {
      for (const n of charge.units) {
        await ensure(`charge: ${charge.title} · unit ${n} · $${charge.amount}`, "payment_requests", { organization: orgId, unit: units[n]!, title: charge.title }, {
          member: members.owner,
          request_type: charge.type,
          amount: charge.amount,
          amount_paid: 0,
          amount_remaining: charge.amount,
          due_date: addDays(opts.today, charge.inDays),
          status: "active",
        });
      }
    }
  }

  return { created, orgIds, newUsers };
}
