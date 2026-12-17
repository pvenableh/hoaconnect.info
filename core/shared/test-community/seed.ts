/**
 * The payments test community (docs/spec-payments-exact.md §8, package 1.11).
 *
 * One small community in Stripe test mode with the people a payments walk needs:
 * an owner with two units (one shared with a co-owner), a treasurer seat, a
 * manager holding the `billing` grant and an admin, and one of each payment
 * state (./payment-states.ts, package 8.1). Framework-free: the seed
 * script (`scripts/seed-test-community.ts`) and the operator's "Reset test data"
 * route (`core/server/api/ops/communities/[id]/payments-reset.post.ts`) both
 * call it, so the two can never drift.
 *
 * Mail: every address is on example.com (RFC 2606: reserved, no mail server) and the
 * billing worker sends a test community's notices through SendGrid's sandbox,
 * which validates the message and delivers nothing.
 */
import { planPaymentStates, writePaymentStates, type PaymentStatesInput, type StateCard, type StatePerson } from "./payment-states";

export const TEST_COMMUNITY = {
  slug: "payments-test",
  name: "Payments Test HOA",
  city: "Miami Beach",
  state: "FL",
  timezone: "America/New_York",
} as const;

export const TEST_MAIL_DOMAIN = "payments-test.example.com";

export type TestPersonKey = "owner" | "coowner" | "treasurer" | "manager" | "admin";

export interface TestPerson {
  key: TestPersonKey;
  first: string;
  last: string;
  email: string;
  /** Has a Directus login (the co-owner is a household member only). */
  login: boolean;
  /** Directus role name for both the user and the member row. */
  role: "HOA Member" | "HOA Admin" | "Property Manager";
}

const mail = (key: string) => `test-${key}@${TEST_MAIL_DOMAIN}`;

export const TEST_PEOPLE: readonly TestPerson[] = [
  { key: "owner", first: "Olive", last: "Owner", email: mail("owner"), login: true, role: "HOA Member" },
  { key: "coowner", first: "Cole", last: "Coowner", email: mail("coowner"), login: false, role: "HOA Member" },
  { key: "treasurer", first: "Tess", last: "Treasurer", email: mail("treasurer"), login: true, role: "HOA Member" },
  { key: "manager", first: "Mina", last: "Manager", email: mail("manager"), login: true, role: "Property Manager" },
  { key: "admin", first: "Avery", last: "Admin", email: mail("admin"), login: true, role: "HOA Admin" },
];

/** The sign-in keys the local env file carries, e.g. `TEST_OWNER_EMAIL`, `TEST_OWNER_PASSWORD`. */
export const loginKeys = (): TestPersonKey[] => TEST_PEOPLE.filter((p) => p.login).map((p) => p.key);

/** The settings a reset puts back: a community that has not saved late fees. */
export const SEEDED_SETTINGS = {
  late_fee_enabled: false,
  late_fee_amount: null,
  late_fee_kind: "flat",
  late_fee_repeat: "once",
  late_fee_cap: null,
  payment_grace_period_days: 7,
} as const;

/** What a reset clears in any test community, children first (foreign keys). */
export const RESET_COLLECTIONS = ["payment_allocations", "payment_transactions", "payment_deposits", "payment_methods", "payment_requests"] as const;

/**
 * What it clears in the seeded one, where walks also leave opening balances,
 * plans, links and routed payouts: left behind without their charges and
 * payments, the books check fails on them. Another test community keeps them
 * (it may be a real board trying its own setup).
 */
export const SEEDED_RESET_COLLECTIONS = [
  "payment_allocations", "payment_transactions", "payment_deposits", "payment_methods", "pay_links",
  "money_approvals", "opening_adjustments", "books_openings", "payment_plans", "payment_requests",
  "payment_expenses", "stripe_payouts", "route_runs", "fund_transfers", "payment_schedules",
] as const;

/** The seeded funds and what each opened with, 60 days back. */
export const SEEDED_FUNDS = [
  { kind: "operating", name: "Operating", opening: 5000, sort: 0 },
  { kind: "reserve", name: "Reserve", opening: 12000, sort: 1 },
] as const;

/** What a reset needs from outside: both optional, and without them that state is left out. */
export interface ResetExtras {
  /** A saved test card for autopay on the community's connected account. */
  card?: (account: string, who: { email: string; name: string }) => Promise<StateCard | null>;
  /** The pay links' signing key (`PAY_LINK_SECRET`). */
  payLinkKey?: Buffer | null;
  now?: Date;
}

/** The part of Stripe's client the saved card needs. */
export interface TestCardStripe {
  customers: {
    list: (p: { email: string; limit: number }, o: { stripeAccount: string }) => Promise<{ data: Array<{ id: string }> }>;
    create: (p: { email: string; name: string; metadata: Record<string, string> }, o: { stripeAccount: string }) => Promise<{ id: string }>;
  };
  paymentMethods: {
    list: (p: { customer: string; type: "card"; limit: number }, o: { stripeAccount: string }) => Promise<{ data: TestCardMethod[] }>;
    attach: (id: string, p: { customer: string }, o: { stripeAccount: string }) => Promise<TestCardMethod>;
  };
}
type TestCardMethod = { id: string; card?: { brand?: string; last4?: string } | null };

/** Find or save Stripe's test Visa for this person on the connected account. Test-mode keys only. */
export async function ensureTestCard(stripe: TestCardStripe, account: string, who: { email: string; name: string }): Promise<StateCard> {
  const on = { stripeAccount: account };
  const customer =
    (await stripe.customers.list({ email: who.email, limit: 1 }, on)).data[0] ??
    (await stripe.customers.create({ email: who.email, name: who.name, metadata: { app: "hoaconnect", purpose: "payments-test-community" } }, on));
  const method =
    (await stripe.paymentMethods.list({ customer: customer.id, type: "card", limit: 1 }, on)).data[0] ??
    (await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id }, on));
  return { customerId: customer.id, paymentMethodId: method.id, brand: method.card?.brand ?? "visa", last4: method.card?.last4 ?? "4242" };
}

export interface SeedCtx {
  baseUrl: string;
  token: string;
  dry: boolean;
  log: (line: string) => void;
}

export interface ConnectResult {
  id: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
}

export interface SeedOptions extends ResetExtras {
  /** A fresh password for each sign-in key, or null to leave the password alone. */
  passwordFor: (key: TestPersonKey) => string | null;
  /** The test-mode connected account the community collects through (not called on a dry run). */
  ensureConnect: (existingId: string | null) => Promise<ConnectResult>;
  /** Today in the community's zone, YYYY-MM-DD. */
  today: string;
}

const qs = (o: Record<string, unknown>) =>
  "?" +
  Object.entries(o)
    .map(([k, v]) => `${k}=${typeof v === "string" ? encodeURIComponent(v) : encodeURIComponent(JSON.stringify(v))}`)
    .join("&");

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthName(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The open charges a fresh community starts with: relative to today, so a reset is never born late. */
export function seededCharges(today: string) {
  const soon = addDays(today, 14);
  const later = addDays(today, 30);
  const next = addDays(today, 45);
  return [
    { who: "owner", unit: "201", title: `Dues, ${monthName(soon)}`, type: "monthly_dues", amount: 250, due: soon },
    { who: "owner", unit: "202", title: `Dues, ${monthName(soon)} (unit 202)`, type: "monthly_dues", amount: 125, due: soon },
    { who: "owner", unit: "201", title: "Roof assessment", type: "assessment", amount: 300, due: later },
    { who: "owner", unit: "201", title: `Dues, ${monthName(next)}`, type: "monthly_dues", amount: 250, due: next },
    { who: "coowner", unit: "202", title: `Dues, ${monthName(soon)} (unit 202)`, type: "monthly_dues", amount: 125, due: soon },
  ] as const;
}

export function makeDx(ctx: SeedCtx) {
  async function dx(endpoint: string, init: RequestInit = {}): Promise<any> {
    const res = await fetch(`${ctx.baseUrl}${endpoint}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.token}`, ...(init.headers as Record<string, string> | undefined) },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${init.method ?? "GET"} ${endpoint.split("?")[0]}: ${(await res.text()).slice(0, 300)}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  const read = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
    (await dx(`/items/${collection}${qs({ limit: -1, ...query })}`))?.data ?? [];
  const write = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    if (ctx.dry) {
      ctx.log(`  (dry) ${label}`);
      return { data: { id: "DRY" } };
    }
    ctx.log(`  ${label}`);
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  return { dx, read, write };
}

/** Delete every row of a collection that belongs to the community. Returns how many. */
async function clearCollection(ctx: SeedCtx, collection: string, orgId: string): Promise<number> {
  const { read, dx } = makeDx(ctx);
  const rows = await read(collection, { filter: { organization: { _eq: orgId } }, fields: "id" });
  const ids = rows.map((r) => r.id as string);
  if (!ids.length) return 0;
  if (ctx.dry) {
    ctx.log(`  (dry) delete ${ids.length} ${collection}`);
    return ids.length;
  }
  for (let i = 0; i < ids.length; i += 100) {
    await dx(`/items/${collection}`, { method: "DELETE", body: JSON.stringify(ids.slice(i, i + 100)) });
  }
  ctx.log(`  deleted ${ids.length} ${collection}`);
  return ids.length;
}

export interface ResetResult {
  cleared: Record<string, number>;
  charges: number;
  reseeded: boolean;
  /** Rows written for the payment states. */
  states: number;
}

/**
 * Put the community's payment data back to the seeded state: charges, payments,
 * allocations, saved methods and deposits go, then the seeded charges, funds,
 * payment states and late-fee settings are written again. A test community that
 * is not the seeded one (it has no seeded household) is only cleared.
 */
export async function resetTestData(ctx: SeedCtx, org: { id: string; slug: string }, today: string, extras: ResetExtras = {}): Promise<ResetResult> {
  const { read, write } = makeDx(ctx);
  const seeded = org.slug === TEST_COMMUNITY.slug;
  // Stripe keeps its test history; rule 28 counts the account only from here (spec-payout-clarity §3.5).
  const stripeBooksFrom = new Date().toISOString();
  const cleared: Record<string, number> = {};
  for (const c of seeded ? SEEDED_RESET_COLLECTIONS : RESET_COLLECTIONS) cleared[c] = await clearCollection(ctx, c, org.id);

  if (!seeded) {
    await write("rule 28 counts Stripe from this reset", "PATCH", `/items/hoa_organizations/${org.id}`, { stripe_books_from: stripeBooksFrom });
    return { cleared, charges: 0, reseeded: false, states: 0 };
  }

  const row = (await read("hoa_organizations", { filter: { id: { _eq: org.id } }, fields: "id,name,stripe_connect_account_id,fund_routing", limit: 1 }))[0] ?? {};
  const account: string | null = row.stripe_connect_account_id ?? null;
  const routed = row.fund_routing === "routed";
  await write("restore the seeded late-fee settings; no opening balances; routing counts from today; rule 28 counts Stripe from this reset", "PATCH", `/items/hoa_organizations/${org.id}`, {
    ...SEEDED_SETTINGS,
    books_start_date: null,
    stripe_books_from: stripeBooksFrom,
    ...(routed ? { fund_routing_from: `${today}T00:00:00.000Z` } : {}),
  });

  // The funds, at their seeded openings.
  const funds = await read("finance_funds", { filter: { organization: { _eq: org.id } }, fields: "id,kind,payout_account" });
  const fundIds = {} as Record<(typeof SEEDED_FUNDS)[number]["kind"], string>;
  for (const f of SEEDED_FUNDS) {
    const opening = { opening_balance: f.opening, opening_balance_date: addDays(today, -60) };
    const found = funds.find((x) => x.kind === f.kind);
    if (found) {
      await write(`fund ${f.name}: opening $${f.opening}`, "PATCH", `/items/finance_funds/${found.id}`, opening);
      fundIds[f.kind] = found.id;
    } else {
      const made = await write(`fund ${f.name}: opening $${f.opening}`, "POST", "/items/finance_funds", {
        organization: org.id, name: f.name, kind: f.kind, status: "active", owner_visible: true, sort: f.sort, ...opening,
      });
      fundIds[f.kind] = made?.data?.id;
    }
  }

  const members = await read("hoa_members", { filter: { organization: { _eq: org.id } }, fields: "id,email" });
  const memberOf = (key: string) => members.find((m) => m.email === mail(key))?.id as string | undefined;
  const units = await read("hoa_units", { filter: { organization: { _eq: org.id } }, fields: "id,unit_number" });
  const unitOf = (n: string) => units.find((u) => u.unit_number === n)?.id as string | undefined;

  let n = 0;
  for (const c of seededCharges(today)) {
    const member = memberOf(c.who);
    const unit = unitOf(c.unit);
    if (!member || !unit) continue;
    await write(`charge: ${c.title} · ${c.who} · $${c.amount}`, "POST", "/items/payment_requests", {
      organization: org.id,
      member,
      unit,
      title: c.title,
      request_type: c.type,
      amount: c.amount,
      amount_paid: 0,
      amount_remaining: c.amount,
      due_date: c.due,
      status: "active",
    });
    n++;
  }

  // One of each payment state (./payment-states.ts).
  const person = (key: TestPersonKey, unit: string): StatePerson | undefined => {
    const member = memberOf(key);
    const p = TEST_PEOPLE.find((x) => x.key === key)!;
    return member ? { member, unit: unitOf(unit) ?? null, name: `${p.first} ${p.last}` } : undefined;
  };
  const owner = TEST_PEOPLE.find((p) => p.key === "owner")!;
  const card = !account || !extras.card
    ? null
    : ctx.dry
      ? { customerId: "cus_DRY", paymentMethodId: "pm_DRY", brand: "visa", last4: "4242" }
      : await extras.card(account, { email: owner.email, name: `${owner.first} ${owner.last}` });
  const reserveAccountId = funds.find((f) => f.kind === "reserve")?.payout_account ?? null;
  const payoutAccount = routed && reserveAccountId
    ? (await read("payout_accounts", { filter: { id: { _eq: reserveAccountId }, organization: { _eq: org.id }, status: { _eq: "active" } }, fields: "id,last4", limit: 1 }))[0]
    : null;
  const input: PaymentStatesInput = {
    orgId: org.id,
    orgName: row.name ?? TEST_COMMUNITY.name,
    today,
    now: extras.now ?? new Date(),
    intentPrefix: "seed_pi_",
    account,
    funds: fundIds,
    people: {
      autopay: person("owner", "201"),
      payLink: person("coowner", "202"),
      pending: person("owner", "202"),
      returned: person("owner", "201"),
      plan: person("owner", "202"),
      reserve: person("coowner", "202"),
    },
    card,
    payLink: extras.payLinkKey ? { key: extras.payLinkKey } : null,
    reserve: payoutAccount && account ? { accountId: payoutAccount.id, last4: payoutAccount.last4 ?? null } : "swept",
    requestedBy: null,
  };
  if (!extras.payLinkKey) ctx.log("  – pay link: PAY_LINK_SECRET is not set — left out");
  if (!card) ctx.log("  – autopay: no connected account or test card — left out");
  // Everything was just cleared, so nothing is there to find (on a dry run too).
  const { created } = await writePaymentStates({ read: async () => [], write }, planPaymentStates(input), { today });
  return { cleared, charges: n, reseeded: n > 0, states: created };
}

export interface SeedResult {
  orgId: string;
  created: boolean;
  reset: ResetResult;
}

/** Make or repair the community, then reset its payment data. Safe to run again. */
export async function seedTestCommunity(ctx: SeedCtx, opts: SeedOptions): Promise<SeedResult> {
  const { dx, read, write } = makeDx(ctx);
  const roles = (await dx(`/roles${qs({ fields: "id,name", limit: 100 })}`))?.data ?? [];
  const roleId = (name: string) => {
    const id = roles.find((r: any) => r.name === name)?.id as string | undefined;
    if (!id) throw new Error(`Role not found: ${name}`);
    return id;
  };

  // 1. The community.
  const orgBody = {
    name: TEST_COMMUNITY.name,
    slug: TEST_COMMUNITY.slug,
    status: "active",
    city: TEST_COMMUNITY.city,
    state: TEST_COMMUNITY.state,
    timezone: TEST_COMMUNITY.timezone,
    is_free_account: true,
    subscription_status: "active",
    payments_test_mode: true,
    payment_instructions: "Mail a check to Payments Test HOA, 1 Test Lane. (Test community: nothing here is real.)",
    modules: {
      feed: true, announcements: true, meetings: true, polls: true, requests: true, moderation: true, documents: true, rules: true,
      directory: true, pets: true, vehicles: true, leases: true, payments: true, expenses: true, email: true, board: true, channels: true, responsibilities: true,
    },
    ...SEEDED_SETTINGS,
  };
  let org = (await read("hoa_organizations", { filter: { slug: { _eq: TEST_COMMUNITY.slug } }, fields: "id,slug,is_demo,stripe_connect_account_id,connect_onboarding_status,payments_test_mode", limit: 1 }))[0];
  const created = !org;
  if (org?.is_demo) throw new Error("The test community's slug belongs to a demo community: refusing.");
  if (!org) {
    org = (await write(`community ${TEST_COMMUNITY.name} (/${TEST_COMMUNITY.slug}) in payments test mode`, "POST", "/items/hoa_organizations", orgBody))?.data;
  } else {
    ctx.log(`  community ${TEST_COMMUNITY.name} exists (${org.id})`);
    if (org.payments_test_mode !== true) throw new Error("The community exists but is not in test mode: refusing to touch it.");
  }
  const orgId: string = org.id;
  if (ctx.dry && created) {
    // Nothing exists to read yet: say what an apply would make.
    ctx.log("  (dry) test-mode connected account, units 201 and 202");
    for (const p of TEST_PEOPLE) ctx.log(`  (dry) ${p.key}: ${p.first} ${p.last} <${p.email}> · ${p.role}${p.login ? " · sign-in (password to the local env file)" : " · no sign-in"}${p.key === "manager" ? " · billing grant" : ""}${p.key === "treasurer" ? " · treasurer seat" : ""}`);
    ctx.log("  (dry) households: owner 100% of 201 and 50% of 202; co-owner 50% of 202");
    ctx.log("  (dry) funds, split dues schedule ($200 + $50) and one of each payment state");
    for (const c of seededCharges(opts.today)) ctx.log(`  (dry) charge: ${c.title} · ${c.who} · $${c.amount} · due ${c.due}`);
    return { orgId, created, reset: { cleared: {}, charges: seededCharges(opts.today).length, reseeded: true, states: 0 } };
  }

  // 2. The test-mode connected account (collecting needs one, autopay too).
  if (ctx.dry) {
    ctx.log(org.stripe_connect_account_id ? `  connected account ${org.stripe_connect_account_id} kept` : "  (dry) create a test-mode connected account");
  } else {
    const acct = await opts.ensureConnect(org.stripe_connect_account_id ?? null);
    // The field's values are none | pending | restricted | active (as the
    // account.updated webhook writes them); Setup › Payouts reads "active" as
    // connected. 1.11 wrote "complete", which read as "Not connected" (review 1.9).
    const onboarding = acct.chargesEnabled ? "active" : "pending";
    if (acct.id !== org.stripe_connect_account_id || !acct.chargesEnabled || org.connect_onboarding_status !== onboarding) {
      await write(`connected account ${acct.id} (charges ${acct.chargesEnabled ? "on" : "not yet on"})`, "PATCH", `/items/hoa_organizations/${orgId}`, {
        stripe_connect_account_id: acct.id,
        connect_onboarding_status: onboarding,
        connect_charges_enabled: acct.chargesEnabled,
        connect_payouts_enabled: acct.payoutsEnabled,
      });
    }
  }

  // 3. Units.
  const unitIds: Record<string, string> = {};
  for (const n of ["201", "202"]) {
    const found = (await read("hoa_units", { filter: { organization: { _eq: orgId }, unit_number: { _eq: n } }, fields: "id", limit: 1 }))[0];
    unitIds[n] = found?.id ?? (await write(`unit ${n}`, "POST", "/items/hoa_units", { organization: orgId, unit_number: n, status: "active", occupancy: "owner" }))?.data?.id;
  }

  // 4. People: a login (when they have one) and a member row each.
  const memberIds: Record<string, string> = {};
  for (const p of TEST_PEOPLE) {
    const role = roleId(p.role);
    let userId: string | null = null;
    if (p.login) {
      const password = opts.passwordFor(p.key as TestPersonKey);
      const user = (await dx(`/users${qs({ filter: { email: { _eq: p.email } }, fields: "id", limit: 1 })}`))?.data?.[0];
      if (user) {
        userId = user.id;
        if (password) await write(`sign-in ${p.email}: password and status reset`, "PATCH", `/users/${user.id}`, { password, status: "active" });
      } else {
        userId = (await write(`user ${p.email}`, "POST", "/users", { email: p.email, password: password ?? undefined, first_name: p.first, last_name: p.last, role, status: "active" }))?.data?.id ?? null;
      }
    }
    const isManager = p.key === "manager";
    const memberBody = {
      organization: orgId,
      ...(userId ? { user: userId } : {}),
      role,
      first_name: p.first,
      last_name: p.last,
      email: p.email,
      member_type: isManager ? null : "owner",
      status: "active",
      ...(isManager ? { is_manager: true, manager_title: "Property Manager", manager_permissions: { billing: true } } : {}),
    };
    const found = (await read("hoa_members", { filter: { organization: { _eq: orgId }, email: { _eq: p.email } }, fields: "id", limit: 1 }))[0];
    memberIds[p.key] = found
      ? ((await write(`member ${p.email}: restore`, "PATCH", `/items/hoa_members/${found.id}`, memberBody), found.id) as string)
      : (await write(`member ${p.first} ${p.last} (${p.key})`, "POST", "/items/hoa_members", memberBody))?.data?.id;
  }

  // 5. Households: the owner holds both units, the co-owner shares 202.
  const links: { member: string; unit: string; pct: number; primary: boolean }[] = [
    { member: "owner", unit: "201", pct: 100, primary: true },
    { member: "owner", unit: "202", pct: 50, primary: false },
    { member: "coowner", unit: "202", pct: 50, primary: true },
  ];
  for (const l of links) {
    const mId = memberIds[l.member];
    const uId = unitIds[l.unit];
    const found = ctx.dry && (mId === "DRY" || uId === "DRY") ? null : (await read("hoa_member_units", { filter: { member_id: { _eq: mId }, unit_id: { _eq: uId } }, fields: "id", limit: 1 }))[0];
    if (!found) {
      await write(`${l.member} ↔ unit ${l.unit} (${l.pct}%)`, "POST", "/items/hoa_member_units", {
        status: "published", member_id: mId, unit_id: uId, member_type: "owner", ownership_percentage: l.pct,
        is_primary_unit: l.primary, can_vote: true, can_manage_billing: true, start_date: "2025-01-01",
      });
    }
  }

  // 6. The treasurer seat.
  const treasurerMember = memberIds.treasurer;
  const seat = treasurerMember && treasurerMember !== "DRY" ? (await read("hoa_board_members", { filter: { hoa_member: { _eq: treasurerMember }, title: { _eq: "treasurer" } }, fields: "id", limit: 1 }))[0] : null;
  if (!seat) await write("treasurer board seat", "POST", "/items/hoa_board_members", { hoa_member: treasurerMember, title: "treasurer", status: "published", term_start: "2025-01-01" });

  // 7. Payment data back to the seeded state: funds, charges, schedules, payment states.
  const reset = await resetTestData(ctx, { id: orgId, slug: TEST_COMMUNITY.slug }, opts.today, opts);
  return { orgId, created, reset };
}
