/**
 * The payments test community (docs/spec-payments-exact.md §8, package 1.11).
 *
 * One small community in Stripe test mode with the people a payments walk needs:
 * an owner with two units (one shared with a co-owner), a treasurer seat, a
 * manager holding the `billing` grant and an admin. Framework-free: the seed
 * script (`scripts/seed-test-community.ts`) and the operator's "Reset test data"
 * route (`core/server/api/ops/communities/[id]/payments-reset.post.ts`) both
 * call it, so the two can never drift.
 *
 * Mail: every address is on example.com (RFC 2606: reserved, no mail server) and the
 * billing worker sends a test community's notices through SendGrid's sandbox,
 * which validates the message and delivers nothing.
 */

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

/** Everything a reset clears, children first (foreign keys). */
export const RESET_COLLECTIONS = ["payment_allocations", "payment_transactions", "payment_deposits", "payment_methods", "payment_requests"] as const;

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

export interface SeedOptions {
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
}

/**
 * Put the community's payment data back to the seeded state: charges, payments,
 * allocations, saved methods and deposits go, then the seeded charges and the
 * seeded late-fee settings are written again. A test community that is not the
 * seeded one (it has no seeded household) is only cleared.
 */
export async function resetTestData(ctx: SeedCtx, org: { id: string; slug: string }, today: string): Promise<ResetResult> {
  const { read, write } = makeDx(ctx);
  const cleared: Record<string, number> = {};
  for (const c of RESET_COLLECTIONS) cleared[c] = await clearCollection(ctx, c, org.id);

  if (org.slug !== TEST_COMMUNITY.slug) return { cleared, charges: 0, reseeded: false };

  await write("restore the seeded late-fee settings", "PATCH", `/items/hoa_organizations/${org.id}`, { ...SEEDED_SETTINGS });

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
  return { cleared, charges: n, reseeded: n > 0 };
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
    payment_instructions: "Mail a cheque to Payments Test HOA, 1 Test Lane. (Test community: nothing here is real.)",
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
    ctx.log("  (dry) dues schedule: $250 monthly, starts in 75 days");
    for (const c of seededCharges(opts.today)) ctx.log(`  (dry) charge: ${c.title} · ${c.who} · $${c.amount} · due ${c.due}`);
    return { orgId, created, reset: { cleared: {}, charges: seededCharges(opts.today).length, reseeded: true } };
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

  // 7. The dues schedule: begins well after the seeded charges, so the worker adds nothing at first.
  const sched = (await read("payment_schedules", { filter: { organization: { _eq: orgId } }, fields: "id", limit: 1 }))[0];
  const scheduleBody = {
    status: "active", organization: orgId, title: "Monthly dues", amount: 250, frequency: "monthly", cadence: "monthly",
    amount_source: "ownership_pct", audience: { all: true }, generate_days_ahead: 14, start_date: addDays(opts.today, 75), next_payment_date: addDays(opts.today, 75),
  };
  if (!sched) await write("dues schedule: $250 monthly, starts in 75 days", "POST", "/items/payment_schedules", scheduleBody);
  else await write("dues schedule: move its start past the seeded charges", "PATCH", `/items/payment_schedules/${sched.id}`, { start_date: scheduleBody.start_date, next_payment_date: scheduleBody.next_payment_date, status: "active" });

  // 8. Payment data back to the seeded state (and open charges written).
  const reset = await resetTestData(ctx, { id: orgId, slug: TEST_COMMUNITY.slug }, opts.today);
  return { orgId, created, reset };
}
