/**
 * An in-memory community for the phone line's org routes (docs/spec-phone-line.md
 * §10, PH.5): people at every standing, a board, a line, choices and calls, and a
 * second community. Built on ideas-db's filter matcher and relation expansion.
 * Every number here is 555-01xx. No real Twilio, Stripe or ElevenLabs call.
 */
import { vi } from "vitest";
import { RELATIONS, matches, project } from "./ideas-db";

export const ORG = "org-1";
export const OTHER = "org-2";
export const SUB_SID = `AC${"b".repeat(32)}`;
export const NUMBER_SID = `PN${"d".repeat(32)}`;
export const REC_SID = `RE${"e".repeat(32)}`;
export const SUB_TOKEN_SEALED = "sealed-sub-token-value";
export const LINE_NUMBER = "+15105550142";

Object.assign(RELATIONS, {
  hoa_board_members: { hoa_member: "hoa_members" },
  hoa_members: { user: "directus_users" },
  phone_lines: { organization: "hoa_organizations" },
  phone_directory_entries: { line: "phone_lines", member: "hoa_members" },
  phone_calls: { routed_member: "hoa_members" },
});

export interface Persona {
  userId: string | null;
  /** Standing in ORG. */
  member: "active" | "inactive" | null;
  admin?: boolean;
  board?: boolean;
}

export const WHO = {
  admin: { userId: "uAd", member: "active", admin: true },
  admin2: { userId: "uAd2", member: "active", admin: true },
  inactiveAdmin: { userId: "uIa", member: "inactive", admin: true },
  manager: { userId: "uMg", member: "active" },
  board: { userId: "uBd", member: "active", board: true },
  member: { userId: "uMe", member: "active" },
  ana: { userId: "uAna", member: "active", board: true },
  newPres: { userId: "uNew", member: "active", board: true },
  outsider: { userId: "uOut", member: null },
  signedOut: { userId: null, member: null },
} satisfies Record<string, Persona>;

export const PHONES: Record<string, string> = { mAna: "(510) 555-0191", mNew: "(510) 555-0192", mMe: "(510) 555-0193", mBd: "(510) 555-0194", mOut: "(415) 555-0195" };

export type Db = Record<string, any[]>;

export function phoneDb(): Db {
  const m = (id: string, user: string | null, first: string, last: string, status = "active", org = ORG) => ({
    id,
    user,
    organization: org,
    status,
    first_name: first,
    last_name: last,
    phone: PHONES[id] ?? null,
  });
  return {
    hoa_organizations: [
      { id: ORG, name: "Elm Court", slug: "elm", timezone: "America/New_York", is_demo: false, active_addons: { phone_line: true } },
      { id: OTHER, name: "Oak Row", slug: "oak", timezone: "America/New_York", is_demo: false, active_addons: { phone_line: true } },
    ],
    directus_users: [],
    hoa_members: [
      m("mAd", "uAd", "Al", "Admin"),
      m("mAna", "uAna", "Ana", "Ruiz"),
      m("mNew", "uNew", "Nia", "Newly"),
      m("mMe", "uMe", "Mo", "Member"),
      m("mBd", "uBd", "Bea", "Board"),
      m("mOut", "uOther", "Olly", "Elsewhere", "active", OTHER),
      m("mNoUser", null, "Nina", "NoLogin"),
    ],
    hoa_board_members: [
      { id: "t1", hoa_member: "mAna", title: "president", status: "published", term_start: "2025-01-01", term_end: null },
      { id: "t2", hoa_member: "mBd", title: "treasurer", status: "published", term_start: "2025-01-01", term_end: null },
    ],
    phone_accounts: [
      { id: "pa1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_token: SUB_TOKEN_SEALED, twilio_subaccount_status: "active", suspended_at: null, monthly_limit_usd: null, usage_month: null, usage_usd: 0 },
    ],
    phone_lines: [
      { id: "L1", organization: ORG, state: "active", state_changed_at: "2026-12-01T00:00:00.000Z", phone_number: LINE_NUMBER, twilio_number_sid: NUMBER_SID, voice: "standard", greeting_text: null, after_hours_text: null, quiet_hours_enabled: false, show_on_site: true, audio: null },
      { id: "L-other", organization: OTHER, state: "active", phone_number: "+15105550177", twilio_number_sid: `PN${"f".repeat(32)}`, voice: "standard" },
    ],
    phone_directory_entries: [
      { id: "e1", organization: ORG, line: "L1", menu_key: 1, label: "the board president", target_kind: "board_seat", board_title: "president", member: null, number: null, active: true, date_created: "2026-12-01T00:00:00Z" },
      { id: "e2", organization: ORG, line: "L1", menu_key: 2, label: "the property manager", target_kind: "member", board_title: null, member: "mMe", number: null, active: true, date_created: "2026-12-01T00:00:01Z" },
      { id: "e-other", organization: OTHER, line: "L-other", menu_key: 1, label: "their office", target_kind: "voicemail", active: true, date_created: "2026-12-01T00:00:00Z" },
    ],
    phone_calls: [
      { id: "c-seat", organization: ORG, outcome: "voicemail", from_number: "+15105550111", entry_label: "the board president", board_title: "president", routed_member: "mAna", voicemail_for: "person", recording_sid: REC_SID, voicemail_duration: 42, transcription: "Please call about the gate.", transcription_status: "completed", heard_at: null, duration: null, date_created: "2026-12-10T10:00:00Z" },
      { id: "c-admins", organization: ORG, outcome: "voicemail", from_number: "+15105550112", entry_label: null, voicemail_for: "admins", recording_sid: `RE${"1".repeat(32)}`, voicemail_duration: 20, transcription: "Hello office.", transcription_status: "completed", date_created: "2026-12-09T10:00:00Z" },
      { id: "c-missed", organization: ORG, outcome: "missed", from_number: "anonymous", date_created: "2026-12-08T10:00:00Z" },
      { id: "c-answered", organization: ORG, outcome: "answered", from_number: "+15105550113", entry_label: "the property manager", duration: 240, routed_member: "mMe", date_created: "2026-12-07T10:00:00Z" },
      { id: "c-person", organization: ORG, outcome: "voicemail", from_number: "+15105550114", entry_label: "the property manager", routed_member: "mMe", voicemail_for: "person", recording_sid: `RE${"2".repeat(32)}`, voicemail_duration: 9, transcription: null, transcription_status: "pending", date_created: "2026-12-06T10:00:00Z" },
      { id: "c-foreign", organization: OTHER, outcome: "voicemail", from_number: "+15105550115", voicemail_for: "admins", recording_sid: `RE${"3".repeat(32)}`, date_created: "2026-12-05T10:00:00Z" },
    ],
  };
}

export const world = {
  db: phoneDb(),
  who: WHO.admin as Persona,
  /** Every Directus write, in order. */
  writes: [] as any[],
  failWriteOn: null as string | null,
  uniqueOn: null as { collection: string; field: string } | null,
};

export function reset(who: Persona = WHO.admin) {
  world.db = phoneDb();
  world.who = who;
  world.writes = [];
  world.failWriteOn = null;
  world.uniqueOn = null;
}

const idOfMember = (userId: string | null) => world.db.hoa_members!.find((r) => r.user === userId && r.organization === ORG);

/** `readItemsBatch`, over the fake: filter, sort, offset, limit, dotted fields. */
export async function fakeBatch(specs: Record<string, any>) {
  const out: Record<string, any[]> = {};
  for (const [k, s] of Object.entries<any>(specs)) {
    let rows = (world.db[s.collection] ?? []).filter((r) => matches(world.db, s.collection, r, s.filter));
    if (s.sort?.length) {
      const [f] = s.sort as string[];
      const desc = f!.startsWith("-");
      const key = desc ? f!.slice(1) : f!;
      rows = rows.slice().sort((a, b) => (desc ? -1 : 1) * String(a[key] ?? "").localeCompare(String(b[key] ?? "")));
    }
    const off = s.offset ?? 0;
    rows = rows.slice(off, s.limit && s.limit > 0 ? off + s.limit : undefined);
    out[k] = rows.map((r) => project(world.db, s.collection, r, s.fields));
  }
  return out;
}

/** What `vi.mock("@directus/sdk")` returns. */
export const sdkMock = () => ({
  readItems: (collection: string, query?: any) => ({ op: "readItems", collection, query }),
  readItem: (collection: string, id: string, query?: any) => ({ op: "readItem", collection, id, query }),
  createItem: (collection: string, data: any) => ({ op: "createItem", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "updateItem", collection, id, data }),
  deleteItem: (collection: string, id: string) => ({ op: "deleteItem", collection, id }),
});

const directus = {
  request: async (o: any) => {
    const table = (world.db[o.collection] ??= []);
    if (o.op === "readItems") return (await fakeBatch({ r: { collection: o.collection, ...o.query } })).r;
    if (o.op === "readItem") return { ...table.find((r) => r.id === o.id) };
    if (world.failWriteOn === o.collection) throw new Error("write failed");
    if (o.op === "createItem") {
      if (world.uniqueOn?.collection === o.collection) throw Object.assign(new Error("unique"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: world.uniqueOn.field } }] });
      if (o.collection === "phone_lines" && table.some((r) => r.organization === o.data.organization)) {
        throw Object.assign(new Error("unique"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: "organization" } }] });
      }
      const row = { id: `${o.collection}-new-${table.length + 1}`, ...o.data };
      table.push(row);
      world.writes.push({ op: "create", collection: o.collection, data: o.data });
      return row;
    }
    if (o.op === "updateItem") {
      if (world.uniqueOn?.collection === o.collection) throw Object.assign(new Error("unique"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE", field: world.uniqueOn.field } }] });
      const row = table.find((r) => r.id === o.id);
      if (!row) throw new Error("no such row");
      Object.assign(row, o.data);
      world.writes.push({ op: "update", collection: o.collection, id: o.id, data: o.data });
      return row;
    }
    if (o.op === "deleteItem") {
      world.db[o.collection] = table.filter((r) => r.id !== o.id);
      world.writes.push({ op: "delete", collection: o.collection, id: o.id });
      return null;
    }
    throw new Error(`unexpected ${o.op}`);
  },
};

/** The role context the persona has in ORG, as `resolveRoleContext` would give. */
function contextOf(p: Persona) {
  const here = p.member !== null;
  const active = p.member === "active";
  return {
    orgId: ORG,
    membershipId: here ? "m" : null,
    active,
    residency: "owner",
    representative: false,
    hats: { board: !!p.board && active, manager: false, admin: here && !!p.admin },
    areas: {},
    isAccountOwner: false,
    managerTitle: null,
    source: "hat",
    helps: [],
  };
}

/** Stand in for Nitro's auto-imports. `getRoleContextWith` really runs the specs against the fake. */
export function stubPhoneGlobals() {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.statusMessage ?? e.message), e));
  vi.stubGlobal("getTypedDirectus", () => directus);
  vi.stubGlobal("readItemsBatch", fakeBatch);
  vi.stubGlobal("getRoleContextWith", async (_e: unknown, orgId: string, extra: Record<string, any>) => {
    const rows = await fakeBatch(extra);
    const p = world.who;
    const context = orgId === ORG ? contextOf(p) : contextOf({ userId: p.userId, member: null });
    return { context, allowed: context.active, rows };
  });
  vi.stubGlobal("getUserSession", async () => (world.who.userId ? { user: { id: world.who.userId } } : {}));
  vi.stubGlobal("useRuntimeConfig", () => ({ twilioAccountSid: `AC${"a".repeat(32)}`, twilioAuthToken: "main-token-for-tests", public: { appUrl: "https://app.example.test" } }));
  vi.stubGlobal("getQuery", (e: any) => e.query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e.body);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.params?.[k]);
  vi.stubGlobal("getRequestHeader", (e: any, k: string) => e.headers?.[k.toLowerCase()]);
  vi.stubGlobal("setResponseHeader", (e: any, k: string, v: string) => ((e.out ??= {})[k.toLowerCase()] = v));
  vi.stubGlobal("setResponseStatus", (e: any, s: number) => (e.status = s));
}

export { idOfMember };
