/**
 * The demo adapter (docs/spec-connections.md, "Adapters"): both categories,
 * from fixed sample data, with no network. The demo community and the tests
 * use it, so no real credentials are ever needed to show or test the feature.
 *
 * None of it is personal data: the people are the demo community's invented
 * residents (their emails at harborviewlofts.demo, hoaconnect.info demo
 * personas or example.com), and the entry photos and camera snapshots are PNGs drawn here
 * (a coloured frame per door or camera), never photographs.
 *
 * Door events are a fixed pattern laid back from `now` (passed in, so tests
 * pin it): the same seed always gives the same events at the same offsets, so
 * the demo always looks recent and the tests are stable.
 *
 * The sync methods (Decided 2) are implemented in memory, per adapter
 * instance, so their shapes are exercised before any real provider has them.
 */
import { deflateSync } from "node:zlib";
import type { PlaidTransaction } from "#core/shared/bank/plaid-map";
import { DEMO_QBO_COMPANY_NAME, DEMO_QBO_REALM, DEMO_QBO_ROWS } from "#core/shared/demo/quickbooks-sample";
import type {
  AccessControlAdapter,
  AccountingAdapter,
  AccountingPush,
  AccountingRef,
  AccountingEntity,
  AccessDoor,
  AccessEvent,
  AccessPerson,
  AccessResult,
  AccessSync,
  BankAccountInfo,
  BankFeedAdapter,
  BankSyncPage,
  Camera,
  CameraAdapter,
  ConnectionImage,
  ListEventsInput,
  ListEventsResult,
} from "#core/shared/connections/categories";

export interface DemoOptions {
  /** The clock events are laid back from. Defaults to the real one. */
  readonly now?: () => Date;
}

// ── Fixed sample data ───────────────────────────────────────────────────────

export const DEMO_DOORS: readonly AccessDoor[] = Object.freeze([
  { id: "door-front", name: "Front entrance" },
  { id: "door-garage", name: "Garage gate" },
  { id: "door-lobby", name: "Lobby inner door" },
  { id: "door-roof", name: "Roof deck" },
]);

export const DEMO_PEOPLE: readonly AccessPerson[] = Object.freeze([
  // The demo community's own residents (core/shared/demo/seed.ts DEMO_UNITS and
  // scenario.ts PERSONAS), so People links each to a Harborview unit and
  // member. Three are there to be flagged: Marcus in the wrong unit, Riley
  // who moved out but can still open doors, and a unit HOA Connect lacks.
  { id: "p-01", name: "Ava Bennett", email: "ava.bennett@harborviewlofts.demo", unit: "101", active: true },
  { id: "p-02", name: "Daniel Okafor", email: "daniel.okafor@harborviewlofts.demo", unit: "101", active: true },
  { id: "p-03", name: "Priya Nair", email: "priya.nair@harborviewlofts.demo", unit: "201", active: true },
  { id: "p-04", name: "Marcus Reyes", email: "marcus.reyes@harborviewlofts.demo", unit: "103", active: true },
  { id: "p-05", name: "Sofia Marchetti", email: "sofia.marchetti@harborviewlofts.demo", unit: "202", active: true },
  { id: "p-06", name: "Owen Owner", email: "demo-owner@hoaconnect.info", unit: "104", active: true },
  { id: "p-07", name: "Tessa Tenant", email: "demo-tenant@hoaconnect.info", unit: "204", active: true },
  { id: "p-08", name: "Bea Board", email: "demo-board@hoaconnect.info", unit: "103", active: true },
  { id: "p-09", name: "Riley Moved", email: "riley.moved@example.com", unit: "302", active: true },
  { id: "p-10", name: "Terry Team", email: "demo-team@hoaconnect.info", unit: "203", active: false },
  { id: "p-11", name: "Cleaning crew", email: null, unit: null, active: true },
  { id: "p-12", name: "Guest suite", email: null, unit: "PH1", active: true },
]);

export const DEMO_CAMERAS: readonly Camera[] = Object.freeze([
  { id: "cam-front", name: "Front entrance", online: true },
  { id: "cam-garage", name: "Garage", online: true },
  { id: "cam-mail", name: "Mail room", online: true },
  { id: "cam-roof", name: "Roof deck", online: false },
]);

/** How many events the feed holds, and over how long. */
export const DEMO_EVENT_COUNT = 60;
const DEMO_EVENT_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
export const DEMO_DEFAULT_PER_PAGE = 25;
export const DEMO_MAX_PER_PAGE = 100;
const METHODS = ["face", "mobile", "pin", "card"] as const;

/** A small fixed-seed generator (mulberry32), so the pattern never changes. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface EventPattern {
  readonly id: string;
  readonly agoMs: number;
  readonly doorIndex: number;
  /** Index into DEMO_PEOPLE, or -1 for an unknown face / code. */
  readonly personIndex: number;
  readonly method: string;
  readonly result: AccessResult;
  readonly hasPhoto: boolean;
}

/** The fixed pattern, newest first. */
const PATTERN: readonly EventPattern[] = (() => {
  const rand = seeded(1033);
  const offsets = Array.from({ length: DEMO_EVENT_COUNT }, () => Math.floor(rand() * DEMO_EVENT_SPAN_MS)).sort((a, b) => a - b);
  return offsets.map((agoMs, i) => {
    const unknown = rand() < 0.08;
    const denied = unknown || rand() < 0.06;
    const method = METHODS[Math.floor(rand() * METHODS.length)]!;
    return {
      id: `evt-${String(i + 1).padStart(3, "0")}`,
      // At least a minute ago, so the newest is never "in the future" of `now`.
      agoMs: agoMs + 60_000,
      doorIndex: Math.floor(rand() * DEMO_DOORS.length),
      personIndex: unknown ? -1 : Math.floor(rand() * DEMO_PEOPLE.length),
      method,
      result: denied ? "denied" : "granted",
      // Face entries carry a photo; so does every denial.
      hasPhoto: method === "face" || denied,
    } satisfies EventPattern;
  });
})();

function eventAt(p: EventPattern, now: number): AccessEvent {
  const person = p.personIndex >= 0 ? DEMO_PEOPLE[p.personIndex]! : null;
  return {
    id: p.id,
    at: new Date(now - p.agoMs).toISOString(),
    door: DEMO_DOORS[p.doorIndex]!.name,
    doorId: DEMO_DOORS[p.doorIndex]!.id,
    person: person ? { id: person.id, name: person.name } : null,
    method: p.method,
    result: p.result,
    hasPhoto: p.hasPhoto,
  };
}

function offsetOf(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  const n = Number(cursor);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

function perPageOf(perPage: number | undefined): number {
  if (!perPage || !Number.isFinite(perPage)) return DEMO_DEFAULT_PER_PAGE;
  return Math.min(DEMO_MAX_PER_PAGE, Math.max(1, Math.floor(perPage)));
}

// ── Sample images (PNG, drawn here) ─────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export const DEMO_IMAGE_WIDTH = 320;
export const DEMO_IMAGE_HEIGHT = 180;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A hue from a string, so each door and camera has its own colour. */
function hueOf(key: string): number {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function rgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/**
 * A 320×180 RGB PNG: a vertical gradient in the subject's hue, a darker frame
 * (a doorway or the camera's field), and a lighter band where a figure would
 * stand when `figure` is set. Abstract on purpose: no one is pictured.
 */
export function demoImagePng(key: string, figure: boolean): Buffer {
  const w = DEMO_IMAGE_WIDTH;
  const h = DEMO_IMAGE_HEIGHT;
  const hue = hueOf(key);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const frame = { x0: Math.round(w * 0.3), x1: Math.round(w * 0.7), y0: Math.round(h * 0.15) };
  const fig = { x0: Math.round(w * 0.44), x1: Math.round(w * 0.56), y0: Math.round(h * 0.4) };
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      let l = 0.25 + 0.35 * (y / h);
      const inFrame = x >= frame.x0 && x < frame.x1 && y >= frame.y0;
      const onEdge = inFrame && (x < frame.x0 + 4 || x >= frame.x1 - 4 || y < frame.y0 + 4);
      if (inFrame) l = 0.18;
      if (onEdge) l = 0.75;
      if (figure && x >= fig.x0 && x < fig.x1 && y >= fig.y0) l = 0.55;
      const [r, g, b] = rgb(hue, 0.45, l);
      const i = row + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const imageCache = new Map<string, Uint8Array>();

function image(key: string, figure: boolean): ConnectionImage {
  const k = `${key}:${figure}`;
  let bytes = imageCache.get(k);
  if (!bytes) {
    bytes = new Uint8Array(demoImagePng(key, figure));
    imageCache.set(k, bytes);
  }
  return { bytes, contentType: "image/png" };
}

// ── Adapters ────────────────────────────────────────────────────────────────

function demoSync(people: AccessPerson[]): AccessSync {
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const find = (id: string) => {
    const i = people.findIndex((p) => p.id === id);
    if (i < 0) throw new Error("No such person in the demo");
    return i;
  };
  return {
    async findPerson({ email, name }) {
      const e = norm(email);
      const n = norm(name);
      return (e && people.find((p) => norm(p.email) === e)) || (n && people.find((p) => norm(p.name) === n)) || null;
    },
    async suspendPerson(id) {
      const i = find(id);
      people[i] = { ...people[i]!, active: false };
    },
    async restorePerson(id) {
      const i = find(id);
      people[i] = { ...people[i]!, active: true };
    },
  };
}

export function demoAccessAdapter(options: DemoOptions = {}): AccessControlAdapter {
  const clock = options.now ?? (() => new Date());
  // Per instance, so sync changes stay with the adapter that made them.
  const people: AccessPerson[] = DEMO_PEOPLE.map((p) => ({ ...p }));
  return {
    provider: "demo",
    category: "access_control",
    async test() {
      return { ok: true };
    },
    async listEvents(input: ListEventsInput = {}): Promise<ListEventsResult> {
      const now = clock().getTime();
      const since = input.since ? Date.parse(input.since) : Number.NaN;
      const all = PATTERN.map((p) => eventAt(p, now)).filter(
        (e) =>
          (Number.isNaN(since) || Date.parse(e.at) >= since) &&
          (!input.door || e.doorId === input.door) &&
          (!input.result || e.result === input.result)
      );
      const from = offsetOf(input.cursor);
      const per = perPageOf(input.perPage);
      const events = all.slice(from, from + per);
      return { events, next: from + per < all.length ? String(from + per) : null };
    },
    async eventPhoto(id: string) {
      const p = PATTERN.find((e) => e.id === id);
      if (!p || !p.hasPhoto) return null;
      return image(DEMO_DOORS[p.doorIndex]!.id, true);
    },
    async listPeople(input: { cursor?: string | null } = {}) {
      const from = offsetOf(input.cursor);
      const per = DEMO_DEFAULT_PER_PAGE;
      return { items: people.slice(from, from + per).map((p) => ({ ...p })), next: from + per < people.length ? String(from + per) : null };
    },
    async listDoors() {
      return DEMO_DOORS.map((d) => ({ ...d }));
    },
    async personUnits() {
      return Object.fromEntries(people.filter((p) => p.unit).map((p) => [p.id, p.unit!]));
    },
    sync: demoSync(people),
  };
}

export function demoCameraAdapter(): CameraAdapter {
  return {
    provider: "demo",
    category: "cameras",
    async test() {
      return { ok: true };
    },
    async listCameras() {
      return DEMO_CAMERAS.map((c) => ({ ...c }));
    },
    async snapshot(id: string) {
      const cam = DEMO_CAMERAS.find((c) => c.id === id);
      if (!cam || !cam.online) return null;
      return image(cam.id, false);
    },
    // The demo has no vendor player: Live is not offered for it.
    async liveUrl(_id: string) {
      return null;
    },
  };
}

// ── Bank feed ───────────────────────────────────────────────────────────────

export const DEMO_BANK_ACCOUNTS: readonly BankAccountInfo[] = Object.freeze([
  { account_id: "demo-acct-1", name: "Demo Operating Checking", mask: "0001", type: "depository", subtype: "checking", balances: { current: 18250.4, available: 18250.4 } },
  { account_id: "demo-acct-2", name: "Demo Reserve Savings", mask: "0002", type: "depository", subtype: "savings", balances: { current: 64000, available: 64000 } },
]);

/** Rows per fake page. */
export const DEMO_BANK_PAGE_SIZE = 10;
/** Days of history the demo feed lays back from `now`. */
export const DEMO_BANK_DAYS = 60;
export const DEMO_BANK_PENDING_ID = "demo-txn-pending";
export const DEMO_BANK_POSTED_ID = "demo-txn-posted";

const MS_DAY = 24 * 60 * 60 * 1000;
const isoDay = (now: Date, daysAgo: number) => new Date(now.getTime() - daysAgo * MS_DAY).toISOString().slice(0, 10);

/**
 * About 60 days of fixed rows, money out positive (Plaid's sign): weekly and
 * monthly bills, a transfer pair (Operating out, Reserve in), a deposit, and a
 * pending row that posts on the last page (the pending id is then removed).
 */
function demoBankRows(now: Date): { all: PlaidTransaction[]; posted: PlaidTransaction } {
  const rows: PlaidTransaction[] = [];
  const add = (id: string, account: string, daysAgo: number, amount: number, name: string, merchant: string | null, category: string, extra: Partial<PlaidTransaction> = {}) =>
    rows.push({ transaction_id: id, account_id: account, amount, date: isoDay(now, daysAgo), name, merchant_name: merchant, pending: false, personal_finance_category: { primary: category }, ...extra });

  for (let week = 0; week < 8; week++) {
    const day = 58 - week * 7;
    add(`demo-txn-landscape-${week}`, "demo-acct-1", day, 410 + week * 5, "GREEN LAWN LANDSCAPING", "Green Lawn Landscaping", "GENERAL_SERVICES");
    if (week % 2 === 0) add(`demo-txn-cleaning-${week}`, "demo-acct-1", day - 1, 275, "SPARKLE CLEAN SVC", "Sparkle Clean", "GENERAL_SERVICES");
  }
  for (let month = 0; month < 2; month++) {
    const day = 55 - month * 30;
    add(`demo-txn-util-${month}`, "demo-acct-1", day, 640.25 + month * 12.5, "CITY WATER AND POWER", "City Water and Power", "RENT_AND_UTILITIES");
    add(`demo-txn-ins-${month}`, "demo-acct-1", day - 3, 1180, "HARBOR INSURANCE PREMIUM", "Harbor Insurance", "GENERAL_SERVICES");
    add(`demo-txn-interest-${month}`, "demo-acct-2", day - 5, -12.34, "INTEREST PAID", null, "INCOME");
  }
  // Dues deposits (money in: negative).
  add("demo-txn-deposit-1", "demo-acct-1", 40, -3250, "DEPOSIT HOA DUES BATCH", null, "INCOME");
  add("demo-txn-deposit-2", "demo-acct-1", 12, -2800.5, "DEPOSIT HOA DUES BATCH", null, "INCOME");
  // The transfer pair: Operating out, Reserve in, same day.
  add("demo-txn-xfer-out", "demo-acct-1", 20, 1500, "ONLINE TRANSFER TO SAV 0002", null, "TRANSFER_OUT");
  add("demo-txn-xfer-in", "demo-acct-2", 20, -1500, "ONLINE TRANSFER FROM CHK 0001", null, "TRANSFER_IN");
  // Pending now, posted on the last page.
  add(DEMO_BANK_PENDING_ID, "demo-acct-1", 2, 96.4, "HARDWARE STORE", "Hardware Store", "HOME_IMPROVEMENT", { pending: true });
  const posted: PlaidTransaction = {
    transaction_id: DEMO_BANK_POSTED_ID,
    account_id: "demo-acct-1",
    amount: 96.4,
    date: isoDay(now, 1),
    name: "HARDWARE STORE",
    merchant_name: "Hardware Store",
    pending: false,
    pending_transaction_id: DEMO_BANK_PENDING_ID,
    personal_finance_category: { primary: "HOME_IMPROVEMENT" },
  };
  // Oldest first, so the pending row falls on a page before the last.
  rows.sort((a, b) => (a.date === b.date ? a.transaction_id.localeCompare(b.transaction_id) : a.date < b.date ? -1 : 1));
  return { all: rows, posted };
}

const demoAccounts = (): BankAccountInfo[] => DEMO_BANK_ACCOUNTS.map((a) => ({ ...a, balances: { ...a.balances } }));

/** A fake cursor is `demo-<offset>`; anything else starts over. */
function demoCursorOffset(cursor: string | null | undefined): number {
  const m = /^demo-(\d+)$/.exec(cursor ?? "");
  return m ? Number(m[1]) : 0;
}

/** Fixed bank data with no network: two accounts, paged with fake cursors. `removeItem` does nothing. */
export function demoBankAdapter(now: () => Date = () => new Date()): BankFeedAdapter {
  return {
    provider: "demo",
    category: "bank_feed",
    async test() {
      return { ok: true };
    },
    async listAccounts() {
      return demoAccounts();
    },
    async syncTransactions(cursor): Promise<BankSyncPage> {
      const { all, posted } = demoBankRows(now());
      const from = demoCursorOffset(cursor);
      // The rows come first; one last page posts the pending row and removes its pending id.
      if (from >= all.length) {
        return { added: [posted], modified: [], removed: [DEMO_BANK_PENDING_ID], accounts: demoAccounts(), nextCursor: `demo-${all.length + 1}`, hasMore: false };
      }
      const to = Math.min(from + DEMO_BANK_PAGE_SIZE, all.length);
      return { added: all.slice(from, to), modified: [], removed: [], accounts: demoAccounts(), nextCursor: `demo-${to}`, hasMore: true };
    },
    async removeItem() {},
  };
}

// ── Accounting ──────────────────────────────────────────────────────────────

const QBO_DATE_FILTER = /TxnDate\s*>=\s*'(\d{4}-\d{2}-\d{2})'/;

/** The sample company's accounts: a bank, the clearing account, fees and what owners owe. */
const DEMO_QBO_ACCOUNTS = [
  { id: "35", name: "Operating Checking", type: "Bank", active: true },
  { id: "36", name: "Reserve Savings", type: "Bank", active: true },
  { id: "90", name: "Stripe Clearing", type: "Other Current Asset", active: true },
  { id: "91", name: "Payment Processing Fees", type: "Expense", active: true },
  { id: "84", name: "Accounts Receivable", type: "Accounts Receivable", active: true },
] as const;

/** What the sample company was given, for the life of the process. */
const demoWritten = new Map<string, { entity: string; syncToken: number }>();
const demoRequests = new Map<string, AccountingRef>();
let demoNextId = 9000;

/** The same `requestId` answers the same record, as Intuit's `requestid` does. */
function demoOnce(requestId: string, make: () => AccountingRef): AccountingRef {
  let done = demoRequests.get(requestId);
  if (!done) demoRequests.set(requestId, (done = make()));
  return { ...done };
}

const demoRefOf = (id: string): AccountingRef => ({ id, syncToken: String(demoWritten.get(id)?.syncToken ?? 0) });

const demoBump = (id: string): AccountingRef => {
  const row = demoWritten.get(id);
  if (row) row.syncToken += 1;
  return demoRefOf(id);
};

const demoAccountingPush: AccountingPush = {
  async write(record, { requestId }) {
    return demoOnce(requestId, () => {
      const id = String(++demoNextId);
      demoWritten.set(id, { entity: record.entity, syncToken: 0 });
      return demoRefOf(id);
    });
  },
  async update(_record, ref, { requestId }) {
    return demoOnce(requestId, () => demoBump(ref.id));
  },
  async voidInvoice(ref, { requestId }) {
    demoOnce(requestId, () => demoBump(ref.id));
  },
  async readOne(entity, id) {
    const sample = (DEMO_QBO_ROWS[entity] as ReadonlyArray<{ Id: string; SyncToken?: string }>).find((r) => r.Id === id);
    if (sample) return { id, syncToken: sample.SyncToken ?? "0" };
    return demoWritten.get(id)?.entity === entity ? demoRefOf(id) : null;
  },
  // The sample company has no QuickBooks Payments, so there is no link to give.
  async invoiceLink() {
    return null;
  },
  async accounts() {
    return DEMO_QBO_ACCOUNTS.map((a) => ({ ...a }));
  },
  async departments() {
    return [];
  },
  async preferences() {
    return { classes: true, locations: false };
  },
};

/**
 * The sample QuickBooks company (core/shared/demo/quickbooks-sample.ts), no
 * network. `query` pages it by position like Intuit's query language and
 * honours the one `where` the backfill sends (`TxnDate >= 'date'`); the
 * `Active` clause is ignored (every sample row is returned). `changedSince`
 * returns nothing: the sample never changes. `push` keeps what it is given in
 * memory and never changes the rows the copy reads.
 */
export function demoAccountingAdapter(): AccountingAdapter {
  return {
    push: demoAccountingPush,
    provider: "demo",
    category: "accounting",
    async test() {
      return { ok: true };
    },
    async companyInfo() {
      return { realmId: DEMO_QBO_REALM, companyName: DEMO_QBO_COMPANY_NAME };
    },
    async query(entity, { where, startPosition, maxResults }) {
      let rows: readonly any[] = DEMO_QBO_ROWS[entity];
      const from = typeof where === "string" ? QBO_DATE_FILTER.exec(where)?.[1] : undefined;
      if (from) rows = rows.filter((r) => typeof r.TxnDate === "string" && r.TxnDate >= from);
      const start = Math.max(1, Math.floor(startPosition) || 1) - 1;
      const size = Math.max(0, Math.floor(maxResults) || 0);
      return { items: structuredClone(rows.slice(start, start + size)) as any, total: rows.length };
    },
    async changedSince(entities: readonly AccountingEntity[]) {
      return Object.fromEntries(entities.map((e) => [e, []]));
    },
  };
}
