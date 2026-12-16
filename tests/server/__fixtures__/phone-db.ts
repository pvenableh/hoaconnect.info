/**
 * A tiny in-memory Directus and a stub Twilio for the phone line's server
 * tests (docs/spec-phone-line.md §16, PH.3). No real Twilio, Stripe or
 * ElevenLabs call, ever: every client here is a recorder.
 *
 * Filters understand flat `_eq` and `_and`. `events` records, in order, every
 * Directus write and every Twilio call, so a test can say "this before that".
 */
import { randomBytes } from "node:crypto";
import { vi } from "vitest";

export const ORG = "org-1";
export const OTHER = "org-2";
export const MAIN_SID = `AC${"a".repeat(32)}`;
export const MAIN_TOKEN = "main-token-for-tests";
export const SUB_SID = `AC${"b".repeat(32)}`;
export const OTHER_SUB_SID = `AC${"c".repeat(32)}`;
export const NUMBER_SID = `PN${"d".repeat(32)}`;
export const APP_URL = "https://app.example.test";
export const LINE = "line-1";

export const events: string[] = [];

type Row = Record<string, any>;

export const db = {
  tables: {} as Record<string, Row[]>,
  failReads: false,
  failWriteOn: null as string | null,
  seq: 0,
  reset() {
    db.tables = { phone_accounts: [], phone_lines: [], phone_directory_entries: [], hoa_organizations: [] };
    db.failReads = false;
    db.failWriteOn = null;
    db.seq = 0;
    events.length = 0;
  },
  rows(table: string) {
    return (db.tables[table] ??= []);
  },
};

const matches = (row: Row, filter: any): boolean => {
  if (!filter) return true;
  return Object.entries(filter).every(([k, v]: [string, any]) => {
    if (k === "_and") return (v as any[]).every((f) => matches(row, f));
    if (v && typeof v === "object" && "_eq" in v) return row[k] === v._eq;
    return true;
  });
};

export function find(table: string, filter: any): Row[] {
  if (db.failReads) throw new Error("directus down");
  return db.rows(table).filter((r) => matches(r, filter));
}

/** `readItemsBatch`, over the fake. A `phone_lines` spec naming `organization.*` gets the community row inlined. */
export async function fakeBatch(specs: Record<string, any>) {
  const out: Record<string, Row[]> = {};
  for (const [k, s] of Object.entries<any>(specs)) {
    let rows = find(s.collection, s.filter).map((r) => ({ ...r }));
    if (s.collection === "phone_lines" && (s.fields as string[]).some((f) => f.startsWith("organization."))) {
      rows = rows.map((r) => ({ ...r, organization: db.rows("hoa_organizations").find((o) => o.id === r.organization) ?? { id: r.organization } }));
    }
    out[k] = rows;
  }
  events.push(`batch:${Object.keys(specs).join(",")}`);
  return out;
}

/** What `vi.mock("@directus/sdk")` returns: an operation is a plain object the fake `request` runs. */
export const sdkMock = {
  readItems: (collection: string, query?: any) => ({ op: "readItems", collection, query }),
  readItem: (collection: string, id: string, query?: any) => ({ op: "readItem", collection, id, query }),
  createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
};

const directus = {
  request: async (o: any) => {
    if (o.op === "readItems") return find(o.collection, o.query?.filter).map((r) => ({ ...r }));
    if (o.op === "createItem") {
      if (db.failWriteOn === o.collection) throw new Error("write failed");
      if (o.collection === "phone_accounts" && db.rows("phone_accounts").some((r) => r.organization === o.data.organization)) {
        throw Object.assign(new Error("unique"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });
      }
      const row = { id: `${o.collection}-${++db.seq}`, ...o.data };
      db.rows(o.collection).push(row);
      events.push(`create:${o.collection}`);
      return row;
    }
    if (o.op === "updateItem") {
      if (db.failWriteOn === o.collection) throw new Error("write failed");
      const row = db.rows(o.collection).find((r) => r.id === o.id);
      if (!row) throw new Error("no such row");
      Object.assign(row, o.data);
      events.push(`update:${o.collection}:${Object.keys(o.data).join(",")}`);
      return row;
    }
    throw new Error(`unexpected op ${o.op}`);
  },
};

// ---- Twilio ----------------------------------------------------------------

export const twilio = {
  ctorArgs: [] as Array<{ sid: string; token: string; opts: any }>,
  accountsList: vi.fn(async (_q?: any): Promise<any[]> => []),
  accountsCreate: vi.fn(async (_q?: any): Promise<any> => ({ sid: SUB_SID, authToken: "sub-token-secret", status: "active" })),
  accountsUpdate: vi.fn(async (_sid: string, _q: any): Promise<any> => ({})),
  numbersList: vi.fn(async (_q?: any): Promise<any[]> => []),
  numbersCreate: vi.fn(async (_q: any): Promise<any> => ({ sid: NUMBER_SID, phoneNumber: "+15105550142" })),
  numbersRemove: vi.fn(async (_sid: string): Promise<any> => true),
  ownedList: vi.fn(async (_q?: any): Promise<any[]> => []),
  usageList: vi.fn(async (_q?: any): Promise<any[]> => [{ price: "0" }]),
  triggersCreate: vi.fn(async (_q: any): Promise<any> => ({ sid: `UT${randomBytes(16).toString("hex")}` })),
  triggersRemove: vi.fn(async (_sid: string): Promise<any> => true),
  reset() {
    twilio.ctorArgs.length = 0;
    for (const f of [
      twilio.accountsList,
      twilio.accountsCreate,
      twilio.accountsUpdate,
      twilio.numbersList,
      twilio.numbersCreate,
      twilio.numbersRemove,
      twilio.ownedList,
      twilio.usageList,
      twilio.triggersCreate,
      twilio.triggersRemove,
    ]) {
      f.mockClear();
    }
    twilio.accountsList.mockImplementation(async () => []);
    twilio.accountsCreate.mockImplementation(async () => ({ sid: SUB_SID, authToken: "sub-token-secret", status: "active" }));
    twilio.accountsUpdate.mockImplementation(async (sid: string, q: any) => {
      events.push(`twilio:account:${q.status}`);
      return {};
    });
    twilio.numbersList.mockImplementation(async () => []);
    twilio.numbersCreate.mockImplementation(async () => ({ sid: NUMBER_SID, phoneNumber: "+15105550142" }));
    twilio.numbersRemove.mockImplementation(async () => true);
    twilio.ownedList.mockImplementation(async () => []);
    twilio.usageList.mockImplementation(async () => [{ price: "0" }]);
    twilio.triggersCreate.mockImplementation(async () => ({ sid: `UT${randomBytes(16).toString("hex")}` }));
    twilio.triggersRemove.mockImplementation(async () => true);
  },
};

/** What `vi.mock("twilio")` returns: the default export is the constructor. */
export function twilioModule() {
  const make = (sid: string, token: string, opts: any) => {
    twilio.ctorArgs.push({ sid, token, opts });
    return {
      api: {
        v2010: {
          accounts: Object.assign((target: string) => ({ update: (q: any) => twilio.accountsUpdate(target, q) }), {
            list: (q: any) => twilio.accountsList(q),
            create: (q: any) => twilio.accountsCreate(q),
          }),
        },
      },
      availablePhoneNumbers: () => ({ local: { list: (q: any) => twilio.numbersList(q) } }),
      incomingPhoneNumbers: Object.assign((target: string) => ({ remove: () => twilio.numbersRemove(target) }), {
        create: (q: any) => twilio.numbersCreate(q),
        list: (q: any) => twilio.ownedList(q),
      }),
      usage: {
        records: { thisMonth: { list: (q: any) => twilio.usageList(q) } },
        triggers: Object.assign((target: string) => ({ remove: () => twilio.triggersRemove(target) }), {
          create: (q: any) => twilio.triggersCreate(q),
        }),
      },
    };
  };
  return { default: make };
}

// ---- Globals -----------------------------------------------------------------

export const config: Record<string, any> = {};

/** Stand in for Nitro's auto-imports and set a fresh key and a fresh world. */
export function stubPhoneGlobals() {
  db.reset();
  twilio.reset();
  for (const k of Object.keys(config)) delete config[k];
  Object.assign(config, {
    twilioAccountSid: MAIN_SID,
    twilioAuthToken: MAIN_TOKEN,
    connectionsSecretKey: randomBytes(32).toString("base64"),
    connectionsSecretKeyPrevious: "",
    phoneMonthlyLimitUsd: undefined,
    public: { appUrl: APP_URL },
  });
  vi.stubGlobal("useRuntimeConfig", () => config);
  vi.stubGlobal("getTypedDirectus", () => directus);
  vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage ?? e.message), e));
}

export function seedOrg(over: Row = {}) {
  db.rows("hoa_organizations").push({ id: ORG, name: "Elm Court", slug: "elm", timezone: "America/New_York", active_addons: { phone_line: true }, is_demo: false, ...over });
}
