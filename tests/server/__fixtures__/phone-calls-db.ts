/**
 * The phone webhooks' world, on top of `phone-db.ts` (docs/spec-phone-line.md §16, PH.6):
 * a fake Directus that knows `phone_calls` (a unique `call_sid`), members and board
 * terms, nested filters and filtered `updateItems`, and a signed-request helper.
 * Nothing here is real Twilio, Stripe or ElevenLabs.
 */
import Twilio from "twilio";
import { vi } from "vitest";
import { APP_URL, LINE, ORG, SUB_SID, db, events, seedOrg, stubPhoneGlobals } from "./phone-db";
import { connectionKeysFromRuntime, sealSecret } from "#core/server/utils/connection-secrets";

export { APP_URL, LINE, ORG, SUB_SID, db, events };
export const SUB_TOKEN = "sub-token-one";
export const CALL_SID = `CA${"1".repeat(32)}`;
export const RECORDING_SID = `RE${"2".repeat(32)}`;
export const CALLER = "+15555550199";
export const NUMBER = "+15105550142";

type Row = Record<string, any>;

/** `failCallReads`: only the call row cannot be read. `failBatch`: batched reads fail but the signature check's own read works, so a handler fails after the check. */
export const faults = { failReads: false, failBatch: false, failCallReads: false, failCreate: false, failUpdate: false };

/** `table.field` to the table an id in that field points at. */
const RELATIONS: Record<string, string> = {
  "hoa_board_members.hoa_member": "hoa_members",
  "phone_calls.line": "phone_lines",
  "phone_calls.organization": "hoa_organizations",
  "phone_calls.entry": "phone_directory_entries",
};

function matches(table: string, row: Row, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, v]: [string, any]) => {
    if (k === "_and") return (v as any[]).every((f) => matches(table, row, f));
    if (k === "_or") return (v as any[]).some((f) => matches(table, row, f));
    if (v && typeof v === "object" && Object.keys(v).some((o) => o.startsWith("_"))) {
      if ("_eq" in v) return row[k] === v._eq;
      if ("_null" in v) return (row[k] == null) === v._null;
      return true;
    }
    const related = RELATIONS[`${table}.${k}`];
    const target = related ? db.rows(related).find((r) => r.id === row[k]) : null;
    return target ? matches(related!, target, v) : false;
  });
}

function select(table: string, filter: any): Row[] {
  if (faults.failReads) throw new Error("directus down");
  return db.rows(table).filter((r) => matches(table, r, filter));
}

/** `readItemsBatch` over the fake. A `phone_lines` spec naming `organization.*` gets the community inlined. */
export async function fakeBatch(specs: Record<string, any>) {
  if (faults.failBatch || (faults.failCallReads && Object.values<any>(specs).some((s) => s.collection === "phone_calls"))) throw new Error("directus down");
  const out: Record<string, Row[]> = {};
  for (const [k, s] of Object.entries<any>(specs)) {
    let rows = select(s.collection, s.filter).map((r) => ({ ...r }));
    if (s.collection === "phone_lines" && (s.fields as string[]).some((f) => f.startsWith("organization."))) {
      rows = rows.map((r) => ({ ...r, organization: db.rows("hoa_organizations").find((o) => o.id === r.organization) ?? { id: r.organization } }));
    }
    if (typeof s.limit === "number" && s.limit > 0) rows = rows.slice(0, s.limit);
    out[k] = rows;
  }
  events.push(`batch:${Object.keys(specs).join(",")}`);
  return out;
}

export const sdkMock = {
  readItems: (collection: string, query?: any) => ({ op: "readItems", collection, query }),
  createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
  updateItems: (collection: string, query: any, data: any) => ({ op: "updateItems", collection, query, data }),
};

export const writes: Array<{ op: string; collection: string; data: Row }> = [];

const directus = {
  request: async (o: any) => {
    if (o.op === "readItems") return select(o.collection, o.query?.filter).map((r) => ({ ...r }));
    if (o.collection === "phone_calls" && (o.op === "createItem" ? faults.failCreate : faults.failUpdate)) throw new Error("write failed");
    if (o.op === "createItem") {
      if (o.collection === "phone_calls" && db.rows("phone_calls").some((r) => r.call_sid === o.data.call_sid)) {
        throw Object.assign(new Error("unique"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });
      }
      const row = { id: `${o.collection}-${++db.seq}`, date_created: new Date().toISOString(), ...o.data };
      db.rows(o.collection).push(row);
      writes.push({ op: "create", collection: o.collection, data: o.data });
      return row;
    }
    if (o.op === "updateItem") {
      const row = db.rows(o.collection).find((r) => r.id === o.id);
      if (!row) throw new Error("no such row");
      Object.assign(row, o.data);
      writes.push({ op: "update", collection: o.collection, data: o.data });
      return row;
    }
    if (o.op === "updateItems") {
      const hit = select(o.collection, o.query?.filter);
      for (const r of hit) Object.assign(r, o.data);
      if (hit.length) writes.push({ op: "update", collection: o.collection, data: o.data });
      return hit;
    }
    throw new Error(`unexpected op ${o.op}`);
  },
};

// ---- Seeds ---------------------------------------------------------------------

export const calls = () => db.rows("phone_calls");
export const theCall = () => calls().find((c) => c.call_sid === CALL_SID);

/** One community with an active line, a menu and a signed-in president. Returns nothing: read `db`. */
export function seedPhoneWorld(over: { org?: Row; line?: Row; account?: Row } = {}) {
  stubPhoneGlobals();
  faults.failReads = faults.failBatch = faults.failCallReads = faults.failCreate = faults.failUpdate = false;
  writes.length = 0;
  vi.stubGlobal("getTypedDirectus", () => directus);
  seedOrg(over.org);
  const keys = connectionKeysFromRuntime();
  db.rows("phone_accounts").push({
    id: "pa-1",
    organization: ORG,
    twilio_subaccount_sid: SUB_SID,
    twilio_subaccount_token: sealSecret(SUB_TOKEN, ORG, keys).sealed,
    key_version: keys.current.version,
    blocked_month: null,
    ...over.account,
  });
  db.rows("phone_lines").push({
    id: LINE,
    organization: ORG,
    state: "active",
    phone_number: NUMBER,
    greeting_text: null,
    after_hours_text: null,
    quiet_hours_enabled: false,
    voice: "standard",
    ...over.line,
  });
  const entry = (id: string, menu_key: number, extra: Row) => db.rows("phone_directory_entries").push({ id, line: LINE, menu_key, label: id, active: true, date_created: "2026-01-01T00:00:00Z", ...extra });
  entry("President", 1, { target_kind: "board_seat", board_title: "president" });
  entry("Office", 2, { target_kind: "number", number: "+15555550150" });
  entry("Voicemail", 3, { target_kind: "voicemail" });
  entry("Neighbor", 4, { target_kind: "member", member: "m-2" });
  entry("Off", 5, { target_kind: "voicemail", active: false });
  const member = (id: string, extra: Row) => db.rows("hoa_members").push({ id, organization: ORG, status: "active", user: null, phone: null, ...extra });
  member("m-1", { user: "u-1", phone: "+15555550101" });
  member("m-2", { user: "u-2", phone: "(555) 555-0102" });
  db.rows("hoa_board_members").push({ id: "b-1", hoa_member: "m-1", title: "president", status: "published", term_start: "2025-01-01", term_end: null });
}

// ---- Signed requests -------------------------------------------------------------

interface Fake {
  node: { req: { url: string; headers: Record<string, string> } };
  _res: { status: number; headers: Record<string, string> };
  _raw: string;
}

export function stubEventGlobals() {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("getHeader", (e: Fake, name: string) => e.node.req.headers[name.toLowerCase()]);
  vi.stubGlobal("readRawBody", async (e: Fake) => e._raw);
  vi.stubGlobal("setResponseStatus", (e: Fake, s: number) => void (e._res.status = s));
  vi.stubGlobal("setResponseHeader", (e: Fake, k: string, v: string) => void (e._res.headers[k] = v));
}

export interface Answer {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Post `fields` to `route` as Twilio would: signed with the sub-account's token over the whole URL, or badly. */
export async function post(handler: (e: any) => Promise<string>, route: string, query: Record<string, string>, fields: Record<string, string> = {}, opts: { signed?: boolean; account?: string } = {}): Promise<Answer> {
  const all = { AccountSid: opts.account ?? SUB_SID, ...fields };
  const qs = new URLSearchParams(query).toString();
  const path = `/api/twilio/${route}${qs ? `?${qs}` : ""}`;
  const headers: Record<string, string> = {};
  if (opts.signed !== false) headers["x-twilio-signature"] = Twilio.getExpectedTwilioSignature(SUB_TOKEN, APP_URL + path, all);
  const e: Fake = { node: { req: { url: path, headers } }, _res: { status: 200, headers: {} }, _raw: new URLSearchParams(all).toString() };
  const body = await handler(e);
  return { status: e._res.status, body, headers: e._res.headers };
}
