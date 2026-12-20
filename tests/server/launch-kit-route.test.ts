// The launch kit's routes (package 5.3a, spec-payments-onboarding §4, §7) on a
// 10-home community: make the kit, download every letter (10 pages), read each
// page's code and open that bill through the pay link's own route; the preview
// link is refused by intent; a household with no code is named. Nothing is sent.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { resetAccountingLeadCache } from "#core/server/utils/quickbooks";
import { resetPayLinkBudget } from "#core/server/utils/pay-links";
import { payQr } from "#core/shared/reporting/pay-block";
import { decodeQr, matrixOf, pageCount, pageStreams } from "./__fixtures__/qr-decode";
import { MemoryStore, fakeSendGrid, simpleDeps } from "./support/email-queue-memory";
import { runBatch } from "#core/server/utils/email-send-queue";
import { HELD_SENTENCE, LAUNCH_BODY_FIELD } from "#core/server/utils/launch-send";

const state = vi.hoisted(() => ({
  db: {} as Record<string, any[]>,
  sent: [] as string[],
  previews: [] as any[],
  allow: ["peter@example.test"] as string[] | null,
  deps: null as any,
  store: null as any,
}));
vi.mock("#core/server/utils/sendgrid", async (orig) => ({
  ...(await orig<any>()),
  outboundAllowList: () => state.allow,
  sendEmail: async (i: any) => void state.sent.push(i.to),
  sendBulkEmail: async (i: any) => void state.sent.push(String(i)),
  sendOrganizationEmail: async (m: any) => {
    state.previews.push(m);
    return { success: true, messageId: "sg-preview" };
  },
}));
// 5.3b: the send's queue is the in-memory store; SendGrid is the fake in `sendDeps()`.
vi.mock("#core/server/utils/launch-send", async (orig) => ({ ...(await orig<any>()), launchSendDeps: async () => state.deps }));
vi.mock("#core/server/utils/email-send-queue", async (orig) => ({ ...(await orig<any>()), directusRecipientStore: () => state.store }));
vi.mock("#core/server/utils/interest-to-date", () => ({ interestToDate: async (_o: string, _m: string, chargeIds: string[]) => ({ chargeIds, posted: [] }) }));
vi.mock("@directus/sdk", async (orig) => ({
  ...(await orig<any>()),
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, data: any) => ({ op: "create", collection, data }),
  createItems: (collection: string, data: any) => ({ op: "create", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "update", collection, ids: [id], data }),
  updateItems: (collection: string, ids: string[], data: any) => ({ op: "update", collection, ids, data }),
  updateItemsBatch: (collection: string, rows: any[]) => ({ op: "batch", collection, rows }),
  uploadFiles: () => ({ op: "upload" }),
  updateFile: () => ({ op: "noop" }),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const make = (await import("#core/server/api/org/setup/launch-kit/index.post")).default as (e: H3Event) => Promise<any>;
const get = (await import("#core/server/api/org/setup/launch-kit/index.get")).default as (e: H3Event) => Promise<any>;
const patch = (await import("#core/server/api/org/setup/launch-kit/[id]/index.patch")).default as (e: H3Event) => Promise<any>;
const letterPdf = (await import("#core/server/api/org/setup/launch-kit/[id]/letter.pdf.get")).default as (e: H3Event) => Promise<Buffer>;
const lettersPdf = (await import("#core/server/api/org/setup/launch-kit/[id]/letters.pdf.get")).default as (e: H3Event) => Promise<Buffer>;
const emailDraft = (await import("#core/server/api/org/setup/launch-kit/[id]/email.get")).default as (e: H3Event) => Promise<any>;
const payGet = (await import("#core/server/api/pay/[token].get")).default as (e: H3Event) => Promise<any>;
const payIntent = (await import("#core/server/api/pay/[token]/intent.post")).default as (e: H3Event) => Promise<any>;
const payQuote = (await import("#core/server/api/pay/[token]/quote.post")).default as (e: H3Event) => Promise<any>;
const sendKit = (await import("#core/server/api/org/setup/launch-kit/[id]/send.post")).default as (e: H3Event) => Promise<any>;
const previewEmail = (await import("#core/server/api/org/setup/launch-kit/[id]/preview-email.post")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const FUND = "33333333-3333-4333-8333-333333333333";
const ADMIN = "77777777-7777-4777-8777-777777777777";
const N = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const id = (kind: number, i: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}`;
const unit = (i: number) => id(1, i);
const member = (i: number) => id(2, i);
const KEY = Buffer.alloc(32, 7);
const event = {} as H3Event;
const appUrl = "https://app.hoaconnect.info";

let request: { params: string; query: Record<string, string>; body: any; url: string };
let respHeaders: Record<string, string>;
let userId: string;

function seed(): Record<string, any[]> {
  return {
    hoa_organizations: [{
      id: ORG, name: "1033 Lenox Condominium Association", slug: "lenox", street_address: "1033 Lenox Ave", city: "Miami Beach", state: "FL", zip: "33139",
      phone: "305-555-0100", email: "board@lenox.example", payment_instructions: null, books_start_date: "2026-12-01", timezone: "America/New_York", is_demo: false, modules: {},
      payments_test_mode: true, stripe_connect_account_id: "acct_1", connect_charges_enabled: true, allocation_order: null, settings: { colors: [{ primary: "#336699" }], logo: { id: "logo-file", width: 400, height: 100 } },
    }],
    hoa_members: [
      { id: id(9, 1), organization: ORG, user: { id: ADMIN }, first_name: "Ada", last_name: "Admin", status: "active", role: "role-admin", email: "ada@example.test" },
      ...N.map((i) => ({
        id: member(i), organization: ORG, user: null, first_name: `Owner${i}`, last_name: "Ruiz", status: "active", role: null,
        email: i === 4 ? null : `owner${i}@example.test`,
        mailing_address: i === 2 ? { line1: "2650 NW 5th Ave", line2: "Apt 3", city: "Miami", state: "FL", zip: "33127" } : null,
      })),
      { id: id(3, 1), organization: ORG, user: null, first_name: "Luis", last_name: "Ruiz", status: "active", email: "luis@example.test" },
      { id: id(3, 2), organization: ORG, user: null, first_name: "Tess", last_name: "Tenant", status: "active", email: "tess@example.test" },
    ],
    hoa_units: N.map((i) => ({ id: unit(i), organization: ORG, unit_number: String(100 + i), status: "active", address: null })),
    hoa_member_units: [
      ...N.map((i) => ({ id: i, member_id: member(i), unit_id: unit(i), member_type: "owner", status: "published", is_primary_unit: true })),
      { id: 20, member_id: id(3, 1), unit_id: unit(1), member_type: "owner", status: "published", is_primary_unit: false },
      { id: 21, member_id: id(3, 2), unit_id: unit(1), member_type: "tenant", status: "published" },
    ],
    // Nine homes owe an old balance; 110 owes nothing.
    payment_requests: N.slice(0, 9).map((i) => ({
      id: id(4, i), organization: ORG, member: member(i), unit: unit(i), fund: FUND, title: "Balance brought forward", status: "active", source: "opening", source_id: id(5, i),
      amount: (500 + i).toFixed(2), amount_paid: "0.00", due_date: "2026-12-01", request_type: "balance_forward", date_created: "2026-12-01T00:00:00Z", period_start: null, metadata: { part: "assessments" },
    })),
    payment_allocations: [],
    payment_transactions: [],
    finance_funds: [{ id: FUND, organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    payment_schedules: [{
      id: id(6, 1), organization: ORG, title: "Dues", amount: "1600.00", frequency: "quarterly", cadence: "quarterly", bill_monthly: true, amount_source: "fixed", split_method: null,
      co_owner_split: null, schedule_group: null, fund_share_bps: null, audience: { all: true }, member: null, fund: FUND, start_date: "2027-01-01", end_date: null, generate_days_ahead: 14, last_generated_period: null, status: "active",
    }],
    launch_kits: [],
    pay_links: [],
    quickbooks_links: [],
    hoa_invitations: [],
    directus_files: [],
  };
}

const idOf = (v: any) => (v && typeof v === "object" ? v.id : v);
function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === "_and") return cond.every((f: any) => matches(row, f));
    if (key === "unit_id" && cond.organization) return true;
    const value = idOf(row[key]);
    if ("_eq" in cond) return (value ?? null) === cond._eq;
    if ("_neq" in cond) return value !== cond._neq;
    if ("_in" in cond) return cond._in.includes(value);
    if ("_null" in cond) return value == null;
    if ("_nnull" in cond) return value != null;
    if ("_gt" in cond) return String(value) > String(cond._gt);
    return true;
  });
}
const rowsOf = (spec: { collection: string; filter?: any; sort?: string[] }) => {
  // The pay link's read of the household's homes: a nested filter, the unit expanded.
  const household = spec.filter?.member_id?.id?._eq;
  if (spec.collection === "hoa_member_units" && household) {
    return state.db.hoa_member_units!.filter((l) => l.member_id === household).map((l) => ({ ...l, unit_id: state.db.hoa_units!.find((u) => u.id === l.unit_id) }));
  }
  let rows = (state.db[spec.collection] ?? []).filter((r) => matches(r, spec.filter));
  if (spec.collection === "pay_links") {
    rows = [...rows].sort((a, b) => String(b.expires_at).localeCompare(String(a.expires_at)));
    // The link route expands its community and household.
    if ((spec.filter as any)?.id) {
      rows = rows.map((r) => ({ ...r, organization: state.db.hoa_organizations![0], member: state.db.hoa_members!.find((m) => m.id === r.member) }));
    }
  }
  return rows.map((r) => ({ ...r }));
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T21:12:00Z"));
});
afterAll(() => void vi.useRealTimers());

beforeEach(() => {
  resetAccountingLeadCache();
  resetPayLinkBudget();
  state.db = seed();
  state.sent = [];
  state.previews = [];
  state.allow = ["peter@example.test"];
  userId = ADMIN;
  request = { params: "", query: {}, body: {}, url: `${appUrl}/api/x` };
  respHeaders = {};
  vi.stubGlobal("useRuntimeConfig", () => ({ payLinkSecret: KEY.toString("base64"), payLinkSecretPrevious: "", public: { appUrl, companyName: "HOA Connect" }, directus: { url: "https://d.test" } }));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: userId } }));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", () => false);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/launch": "folder-launch" } }));
  vi.stubGlobal("getRouterParam", () => request.params);
  vi.stubGlobal("getQuery", () => request.query);
  vi.stubGlobal("readBody", async () => request.body);
  vi.stubGlobal("setHeader", (_e: unknown, k: string, v: string) => (respHeaders[k] = v));
  vi.stubGlobal("setResponseHeaders", () => undefined);
  vi.stubGlobal("getRequestHeader", (_e: unknown, n: string) => (n.toLowerCase() === "content-type" ? "application/json" : undefined));
  vi.stubGlobal("getRequestURL", () => new URL(request.url));
  vi.stubGlobal("clientIp", () => "203.0.113.9");
  vi.stubGlobal("rateLimit", () => true);
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, rowsOf(s)])));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "read") return rowsOf({ collection: op.collection, filter: op.query.filter });
      if (op.op === "create") {
        const rows = (Array.isArray(op.data) ? op.data : [op.data]).map((d: any) => ({ id: d.id ?? id(7, state.db[op.collection]!.length + 1), date_created: new Date().toISOString(), ...d }));
        state.db[op.collection]!.push(...rows);
        return Array.isArray(op.data) ? rows : rows[0];
      }
      if (op.op === "update") for (const row of state.db[op.collection]!) if (op.ids.includes(row.id)) Object.assign(row, op.data);
      if (op.op === "upload") {
        state.db.directus_files!.push({ id: id(8, state.db.directus_files!.length + 1) });
        return state.db.directus_files!.at(-1);
      }
      return null;
    },
  }));
});

const makeKit = async (body: Record<string, unknown> = {}) => {
  request.body = { orgId: ORG, ...body };
  const { id: kitId } = await make(event);
  request.params = kitId;
  request.body = {};
  return kitId as string;
};
const status = () => {
  request.query = { orgId: ORG };
  return get(event);
};
const tokenOf = (url: string) => url.split("/pay/")[1]!;

describe("the test decoder", () => {
  it("reads what the pay block draws", () => {
    const url = `${appUrl}/pay/${"Ab3_".repeat(14)}`;
    expect(decodeQr(payQr(url))).toBe(url);
  });
});

describe("a 10-home community", () => {
  it("makes a kit, sends nothing and stores no file", async () => {
    await makeKit();
    expect(state.db.launch_kits![0]).toMatchObject({ status: "current", households: 10, letters_only: 1, no_code: [], created_by: ADMIN });
    // $501 … $509 owed today, and the first $533.33 of dues for every home.
    const owed = N.slice(0, 9).reduce((s, i) => s + (500 + i) * 100, 0);
    expect(state.db.launch_kits![0]!.total_cents).toBe(owed + 10 * 53333);
    expect(state.db.pay_links).toHaveLength(10);
    expect(state.db.directus_files).toHaveLength(0);
    expect(state.sent).toEqual([]);
  });

  it("draws 10 pages whose codes each open that household's bill", async () => {
    await makeKit();
    const pdf = await lettersPdf(event);
    expect(respHeaders["Content-Type"]).toBe("application/pdf");
    expect(pageCount(pdf)).toBe(10);
    const pages = pageStreams(pdf);
    expect(pages).toHaveLength(10);
    const opened: string[] = [];
    for (const [i, page] of pages.entries()) {
      const url = decodeQr(matrixOf(page, 144)!);
      expect(url.startsWith(`${appUrl}/pay/`)).toBe(true);
      request.params = tokenOf(url);
      request.url = url;
      const bill = await payGet(event);
      opened.push(bill.units.join());
      expect(page).toContain(`Owner${i + 1} Ruiz`);
      request.params = state.db.launch_kits![0]!.id;
    }
    expect(opened).toEqual(N.map((i) => `Unit ${100 + i}`));
    // The co-owner is named beside the owner; the tenant nowhere.
    expect(pages[0]).toContain("Owner1 Ruiz and Luis Ruiz");
    expect(pdf.toString("latin1")).not.toContain("Tess");
    expect(pages.join()).not.toContain("Tess");
    expect(pages[9]).toContain("Nothing is owed today. Your first bill, $533.33, is due Jan 1, 2027.");
    expect(pages[0]).toContain("Owed today");
    expect(pages[0]).toContain("January 2027 dues \\(1 of 3 for January-March 2027\\)");
    expect(pages[0]).toContain("Works until Feb 16, 2027");
    expect(pages[1]).toContain("2650 NW 5th Ave, Apt 3");
    // Kept in Records › Launch, on the kit.
    expect(state.db.launch_kits![0]!.letters_file).toBe(state.db.directus_files![0]!.id);
    expect(state.sent).toEqual([]);
  });

  it("previews one letter and its email, and the email's link cannot pay", async () => {
    await makeKit();
    request.query = { memberId: member(1) };
    const pdf = await letterPdf(event);
    expect(pageCount(pdf)).toBe(1);
    expect(state.db.launch_kits![0]!.previewed_by).toBe(ADMIN);
    const email = await emailDraft(event);
    expect(email.to.map((t: any) => t.email)).toEqual(["owner1@example.test", "luis@example.test"]);
    // A letter from the board in the community's dress.
    expect(email.html).toContain("https://d.test/assets/logo-file?");
    expect(email.html.match(/Sincerely/g)).toHaveLength(1);
    expect(email.html).toContain("1033 Lenox Condominium Association Board of Directors");
    const href = email.html.match(/href="([^"]+\/pay\/[^"]+)"/)![1] as string;
    expect(href).toMatch(/\?preview=1$/);
    expect(state.sent).toEqual([]);

    request.params = tokenOf(href.split("?")[0]!);
    request.url = href;
    const bill = await payGet(event);
    expect(bill).toMatchObject({ preview: true, units: ["Unit 101"] });
    expect(state.db.pay_links!.every((l) => !l.opened_count)).toBe(true);
    request.body = { chargeIds: [id(4, 1)], method: "us_bank_account", quoteTotalCents: 50400, sheetId: id(9, 9) };
    await expect(payIntent(event)).rejects.toMatchObject({ statusCode: 403, data: { reason: "preview" } });
    await expect(payQuote(event)).rejects.toMatchObject({ statusCode: 403, data: { reason: "preview" } });
    request.url = `${appUrl}/api/pay/x/intent`;
    request.body = { ...request.body, preview: 1 };
    await expect(payIntent(event)).rejects.toMatchObject({ statusCode: 403, data: { reason: "preview" } });
  });

  it("names a household whose link cannot be made", async () => {
    state.db.hoa_members!.find((m) => m.id === member(3))!.status = "inactive";
    await makeKit();
    expect(state.db.launch_kits![0]!.no_code).toEqual([{ memberId: member(3), why: "This owner isn't active" }]);
    const answer = await status();
    expect(answer.checks.find((c: any) => c.id === "no_code")).toMatchObject({ title: "1 household has no pay code", items: ["Unit 103 (Owner3 Ruiz): This owner isn't active"] });
    expect(answer.households.find((h: any) => h.memberId === member(3)).hasCode).toBe(false);
    expect(answer.privateTo).toEqual(["peter@example.test"]);
  });

  it("keeps the board's words over a remake, forgets the preview when they change, and says when figures moved", async () => {
    const first = await makeKit();
    request.query = { memberId: member(1) };
    await letterPdf(event);
    request.body = { intro: "Hello neighbours." };
    await patch(event);
    expect(state.db.launch_kits![0]).toMatchObject({ intro: "Hello neighbours.", previewed_at: null });
    expect((await status()).kit.changed).toBe(false);

    state.db.payment_requests![0]!.amount_paid = "501.00";
    expect((await status()).kit.changed).toBe(true);

    await makeKit();
    expect(state.db.launch_kits!.map((k) => k.status)).toEqual(["replaced", "current"]);
    expect(state.db.launch_kits![1]!.intro).toBe("Hello neighbours.");
    // The links made the first time are the ones printed again.
    expect(state.db.pay_links).toHaveLength(10);
    request.params = first;
    await expect(patch(event)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("names the seated treasurer for questions, else the community's email", async () => {
    const { questionsLine } = await import("#core/server/utils/launch-kit");
    const org = { email: "board@lenox.example", phone: "305-555-0100" };
    const seated = { id: id(9, 1), organization: ORG, user: { id: ADMIN }, first_name: "Ada", last_name: "Admin", status: "active", board_member_terms: [{ title: "treasurer", status: "published" }] };
    expect(questionsLine({ orgId: ORG, org, members: [seated] } as any)).toBe("Ada Admin, Treasurer · 305-555-0100");
    expect(questionsLine({ orgId: ORG, org, members: [] } as any)).toBe("board@lenox.example · 305-555-0100");
  });

  it("is closed to an owner", async () => {
    userId = "99999999-9999-4999-8999-999999999999";
    await expect(makeKit()).rejects.toMatchObject({ statusCode: 403 });
    await expect(status()).rejects.toMatchObject({ statusCode: 403 });
    expect(state.db.launch_kits).toHaveLength(0);
  });
});

// ── 5.3b: the send, while private and not ───────────────────────────────────

describe("sending the kit (5.3b)", () => {
  let store: InstanceType<typeof MemoryStore>;
  let sg: ReturnType<typeof fakeSendGrid>;
  let created: number;

  beforeEach(() => {
    store = new MemoryStore();
    sg = fakeSendGrid();
    created = 0;
    state.store = store;
    state.deps = {
      store,
      async createEmail(data: Record<string, unknown>) {
        const emailId = `email-${++created}`;
        store.addEmail({ id: emailId, ...data } as any);
        return emailId;
      },
      async deleteEmail(emailId: string) {
        store.emails.delete(emailId);
      },
      async claimKit(kitId: string, emailId: string) {
        const kit = state.db.launch_kits!.find((k) => k.id === kitId)!;
        if (!kit.email) kit.email = emailId;
        return kit.email ?? null;
      },
      async releaseKit(kitId: string, emailId: string) {
        const kit = state.db.launch_kits!.find((k) => k.id === kitId)!;
        if (kit.email === emailId) kit.email = null;
      },
      async tick(emailId: string) {
        for (const m of state.db.hoa_members!) if (m.email) store.addMember({ id: m.id, email: m.email });
        return runBatch({ store, emailId, worker: "inline", budgetMs: 20_000, clock: { now: () => Date.now(), sleep: async () => {} }, ...simpleDeps(sg, { emailClass: "essential" }) });
      },
      now: () => Date.now(),
    };
  });

  const previewed = async () => {
    const kitId = await makeKit();
    request.query = { memberId: member(1) };
    await letterPdf(event);
    request.query = {};
    return kitId;
  };
  const press = () => {
    request.body = { clientKey: "k1" };
    return sendKit(event);
  };

  it("with the allow-list set, writes a row per address, delivers only the allowed one and holds the rest as private", async () => {
    state.allow = ["owner3@example.test"];
    await previewed();
    const answer = await press();

    // Ten households: nine with an email (home 104 has none), and Luis co-owns 101: ten addresses.
    const rows = store.rowsOf("email-1");
    expect(rows).toHaveLength(10);
    expect(sg.calls).toEqual(["owner3@example.test"]);
    const held = rows.filter((r) => r.status === "suppressed");
    expect(held).toHaveLength(9);
    expect(held.every((r) => r.suppressed_reason === "private" && r.member_fields === null)).toBe(true);
    expect(rows.find((r) => r.recipient_email === "owner3@example.test")!.status).toBe("sent");
    expect(answer).toMatchObject({ already: false, privateTo: ["owner3@example.test"], send: { rows: 10, sent: 1, held: 9, queued: 0, suppressed: 0, phase: "done" } });

    // The kit's counts: held reads as held, never as sent.
    const got = await status();
    expect(got.send).toMatchObject({ sent: 1, held: 9 });
    expect(store.email("email-1")).toMatchObject({ status: "sent", total_recipients: 1, total_suppressed: 9, email_type: "notice", content_mode: "mjml" });
    expect(state.db.launch_kits![0]!.email).toBe("email-1");
  });

  it("carries each household's real link, never the preview's, and the co-owner gets the household's", async () => {
    state.allow = null;
    await previewed();
    await press();
    const rows = store.rowsOf("email-1");
    const body = (address: string) => String(rows.find((r) => r.recipient_email === address)!.member_fields![LAUNCH_BODY_FIELD]);
    const href = (address: string) => /href="([^"]+\/pay\/[^"]+)"/.exec(body(address))![1]!;
    expect(href("owner1@example.test")).not.toContain("preview");
    expect(href("luis@example.test")).toBe(href("owner1@example.test"));
    expect(href("owner2@example.test")).not.toBe(href("owner1@example.test"));
    expect(rows.find((r) => r.recipient_email === "luis@example.test")!.dedupe_key).toBe(`launch:${state.db.launch_kits![0]!.id}:${member(1)}:luis@example.test`);
    // Tenants get nothing.
    expect(rows.some((r) => r.recipient_email === "tess@example.test")).toBe(false);
  });

  it("writes nothing on a second press, or on two at once", async () => {
    state.allow = ["owner3@example.test"];
    await previewed();
    const [a, b] = await Promise.all([press(), press()]);
    expect([a.already, b.already].sort()).toEqual([false, true]);
    expect(store.rows.size).toBe(10);
    expect(store.emails.size).toBe(1);
    const again = await press();
    expect(again).toMatchObject({ already: true, send: { sent: 1, held: 9 } });
    expect(store.rows.size).toBe(10);
    expect(sg.calls).toEqual(["owner3@example.test"]);
  });

  it("without the allow-list delivers every row", async () => {
    state.allow = null;
    await previewed();
    const answer = await press();
    expect(sg.calls.sort()).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10].map((i) => `owner${i}@example.test`).concat("luis@example.test").sort());
    expect(answer).toMatchObject({ privateTo: null, send: { rows: 10, sent: 10, held: 0 } });
  });

  it("when every address is held, delivers nothing and says so", async () => {
    state.allow = ["nobody@example.test"];
    await previewed();
    const answer = await press();
    expect(sg.calls).toEqual([]);
    expect(answer.send).toMatchObject({ rows: 10, sent: 0, held: 10, queued: 0, phase: "done" });
    expect(store.email("email-1")).toMatchObject({ status: "failed", total_sent: 0, send_errors: [HELD_SENTENCE] });
  });

  it("refuses before the preview, and when the figures moved", async () => {
    await makeKit();
    await expect(press()).rejects.toMatchObject({ statusCode: 409, data: { reason: "not_previewed" } });
    await previewed();
    state.db.payment_requests!.push({ ...state.db.payment_requests![0], id: id(4, 99), amount: "10.00" });
    await expect(press()).rejects.toMatchObject({ statusCode: 409, data: { reason: "kit_changed" } });
    expect(store.rows.size).toBe(0);
    expect(store.emails.size).toBe(0);
  });

  it("is closed to an owner", async () => {
    await previewed();
    userId = "88888888-8888-4888-8888-888888888888";
    state.db.hoa_members!.push({ id: id(9, 2), organization: ORG, user: { id: userId }, first_name: "Olive", last_name: "Owner", status: "active", role: null, email: "olive@example.test" });
    await expect(press()).rejects.toMatchObject({ statusCode: 403 });
    expect(store.rows.size).toBe(0);
  });

  describe("Email Me This Preview", () => {
    const ask = () => {
      request.body = { memberId: member(1) };
      return previewEmail(event);
    };

    it("is 403 to an asker not on the allow-list, and sends nothing", async () => {
      await makeKit();
      await expect(ask()).rejects.toMatchObject({ statusCode: 403, data: { reason: "not_allowed_private" } });
      expect(state.previews).toEqual([]);
      expect(state.db.launch_kits![0]!.previewed_at ?? null).toBeNull();
    });

    it("goes to the asker only, marked preview, with the read-only link", async () => {
      state.allow = ["ada@example.test"];
      await makeKit();
      const answer = await ask();
      expect(answer).toEqual({ ok: true, sentTo: "ada@example.test" });
      expect(state.previews).toHaveLength(1);
      const msg = state.previews[0];
      expect(msg.to).toBe("ada@example.test");
      expect(msg.subject).toMatch(/^\[Preview\] /);
      expect(msg.html).toContain("?preview=1");
      expect(state.db.launch_kits![0]!.previewed_at).toBeTruthy();
      expect(state.db.launch_kits![0]!.email ?? null).toBeNull();
    });

    it("goes when nothing is private", async () => {
      state.allow = null;
      await makeKit();
      await expect(ask()).resolves.toMatchObject({ sentTo: "ada@example.test" });
    });
  });
});
