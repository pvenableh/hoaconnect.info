/**
 * An in-memory community for the idea routes (docs/spec-ideas.md): an author,
 * another owner, a tenant, a board seat, an admin, a manager with the
 * `feedback` grant, a `projects` helper, a pending member, an outsider, and a
 * second community.
 *
 * Unlike decisions-db.ts this is a small generic Directus: a filter matcher
 * (`_eq`, `_neq`, `_in`, `_null`, `_gte`, `_lte`, `_starts_with`, `_or`, `_and`, and
 * relational filters through RELATIONS), dotted `fields` expanded through the
 * same map, `count: "*"` specs, sort, and the `user-created` / date stamps a
 * create or update made with the app's token gets. `stubIdeaGlobals` stands
 * in for Nitro's auto-imports.
 */
import { vi } from "vitest";

export const ORG = "org-1";
export const OTHER = "org-2";
/** The user Directus stamps on a create made with the app's token. */
export const TOKEN_USER = "app-token-user";

export interface Who {
  userId: string | null;
  memberId: string | null;
  first_name?: string;
  last_name?: string;
  status: "active" | "pending" | "inactive" | null;
  admin?: boolean;
  board?: boolean;
  feedback?: boolean;
  projects?: boolean;
  meetings?: boolean;
}

export const WHO = {
  author: { userId: "uA", memberId: "mA", first_name: "Jane", last_name: "Ames", status: "active" },
  ownerB: { userId: "uB", memberId: "mB", first_name: "Bo", last_name: "Bell", status: "active" },
  tenant: { userId: "uT", memberId: "mT", first_name: "Ty", last_name: "Tran", status: "active" },
  board: { userId: "uBd", memberId: "mBd", first_name: "Bea", last_name: "Board", status: "active", board: true },
  admin: { userId: "uAd", memberId: "mAd", first_name: "Al", last_name: "Admin", status: "active", admin: true },
  manager: { userId: "uM", memberId: "mM", first_name: "Mo", last_name: "Mgr", status: "active", feedback: true },
  projects: { userId: "uP", memberId: "mP", first_name: "Pat", last_name: "Proj", status: "active", projects: true },
  pending: { userId: "uPe", memberId: "mPe", first_name: "Pen", last_name: "Ding", status: "pending" },
  outsider: { userId: "uX", memberId: null, status: null },
  nobody: { userId: null, memberId: null, status: null },
} satisfies Record<string, Who>;

export type Db = Record<string, any[]>;

/** m2o relations: collection.field → related collection. */
export const RELATIONS: Record<string, Record<string, string>> = {
  hoa_ideas: {
    organization: "hoa_organizations",
    category: "hoa_idea_categories",
    user_created: "directus_users",
    decision: "hoa_polls",
    project: "hoa_projects",
  },
  hoa_ideas_images: { hoa_ideas_id: "hoa_ideas", directus_files_id: "directus_files" },
  hoa_idea_supports: { idea: "hoa_ideas", member: "hoa_members", user: "directus_users" },
  hoa_idea_events: { idea: "hoa_ideas", actor: "directus_users" },
  hoa_comments: { user_created: "directus_users" },
  hoa_idea_reports: { idea: "hoa_ideas", reporter: "directus_users", resolved_by: "directus_users" },
  hoa_members: { user: "directus_users" },
  hoa_board_members: { hoa_member: "hoa_members" },
  hoa_board_approvals: { organization: "hoa_organizations", decision: "hoa_polls", idea: "hoa_ideas", meeting: "hoa_meetings", project: "hoa_projects", decided_by: "directus_users", moved_by: "hoa_members", seconded_by: "hoa_members" },
  hoa_board_approval_votes: { approval: "hoa_board_approvals", member: "hoa_members" },
  hoa_meeting_papers: { meeting: "hoa_meetings" },
  hoa_team_members: { team: "hoa_teams", user: "directus_users" },
  directus_users: { avatar: "directus_files" },
  // Decisions, for the loop (idea-loop.test.ts): the open route's and the decision read's relational filters.
  hoa_polls: { cover_image: "directus_files", organization: "hoa_organizations" },
  hoa_poll_options: { poll: "hoa_polls" },
  hoa_poll_options_images: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
  hoa_poll_options_attachments: { hoa_poll_options_id: "hoa_poll_options", directus_files_id: "directus_files" },
  hoa_poll_votes: { cast_by: "hoa_members" },
  hoa_poll_vote_log: { member: "hoa_members" },
  hoa_member_units: { unit_id: "hoa_units", member_id: "hoa_members" },
  payment_names: { unit: "hoa_units", vendor: "hoa_vendors" },
  bank_transactions: { unit: "hoa_units", vendor: "hoa_vendors" },
};

/** What Directus does to the ideas when a decision or a project is deleted: SET NULL. */
const SET_NULL: Record<string, Array<[string, string]>> = {
  hoa_polls: [["hoa_ideas", "decision"]],
  hoa_projects: [["hoa_ideas", "project"], ["hoa_board_approvals", "project"]],
};

/** The bytes `readAssetArrayBuffer` answers: a JPEG's first bytes. */
export const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

/** The role ids `useRuntimeConfig` gives (who runs ideas is read from them). */
export const ROLES = { hoaAdmin: "role-hoa-admin", propertyManager: "role-pm", member: "role-member" };

const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const FILE = {
  namedImg: uuidOf(901),
  anonImg: uuidOf(902),
  hiddenImg: uuidOf(903),
  foreignImg: uuidOf(904),
  loose: uuidOf(905),
};

export function ideasDb(): Db {
  const people = Object.values(WHO as Record<string, Who>).filter((w) => w.userId);
  return {
    directus_users: people.map((w) => ({ id: w.userId, first_name: w.first_name ?? null, last_name: w.last_name ?? null, avatar: null })),
    hoa_members: people
      .filter((w) => w.memberId)
      .map((w) => ({
        id: w.memberId,
        user: w.userId,
        organization: ORG,
        status: w.status,
        first_name: w.first_name ?? null,
        last_name: w.last_name ?? null,
        role: w.admin ? ROLES.hoaAdmin : w.feedback ? ROLES.propertyManager : ROLES.member,
        manager_permissions: w.feedback ? { feedback: true } : w.meetings ? { meetings: true } : null,
      })),
    // The board seat's current term: who runs ideas is read from it.
    hoa_board_members: [{ id: "term-1", hoa_member: "mBd", status: "published", term_start: "2026-01-01", term_end: null }],
    hoa_area_grants: [],
    hoa_team_members: [],
    hoa_teams: [],
    hoa_organizations: [{ id: ORG, slug: "oak" }, { id: OTHER, slug: "elm" }],
    hoa_idea_categories: [
      { id: "c-amen", organization: ORG, label: "Amenities", sort: 1, archived: false },
      { id: "c-old", organization: ORG, label: "Parking", sort: 2, archived: true },
      { id: "c-foreign", organization: OTHER, label: "Theirs", sort: 1, archived: false },
    ],
    hoa_polls: [
      { id: "dec-draft", organization: ORG, title: "Draft vote", status: "draft", kind: "poll" },
      { id: "dec-open", organization: ORG, title: "Open vote", status: "open", kind: "poll" },
    ],
    hoa_projects: [
      { id: "proj-hidden", organization: ORG, title: "Board-only project", status: "planning", member_visible: false },
      { id: "proj-shown", organization: ORG, title: "Garden beds", status: "in_progress", member_visible: true },
    ],
    hoa_ideas: [
      { id: "i-named", organization: ORG, title: "Bike racks", body: "By the gate.", category: "c-amen", status: "submitted", is_anonymous: false, is_hidden: false, support_count: 0, comment_count: 0, user_created: "uA", date_created: "2026-11-01T10:00:00.000Z", date_updated: "2026-11-01T10:00:00.000Z" },
      { id: "i-anon", organization: ORG, title: "Quiet hours", body: "After ten.", category: "c-old", status: "under_review", is_anonymous: true, is_hidden: false, support_count: 1, comment_count: 0, user_created: "uA", user_updated: "uA", decision: "dec-draft", project: "proj-hidden", date_created: "2026-11-02T10:00:00.000Z", date_updated: "2026-11-05T10:00:00.000Z" },
      { id: "i-hidden", organization: ORG, title: "Rude idea", body: "…", category: null, status: "submitted", is_anonymous: false, is_hidden: true, hidden_reason: "Offensive", support_count: 0, comment_count: 0, user_created: "uB", date_created: "2026-11-03T10:00:00.000Z", date_updated: "2026-11-03T10:00:00.000Z" },
      { id: "i-approved", organization: ORG, title: "Garden", body: "Raised beds.", category: "c-amen", status: "approved", is_anonymous: false, is_hidden: false, support_count: 3, comment_count: 2, user_created: "uB", decision: "dec-open", project: "proj-shown", date_created: "2026-10-01T10:00:00.000Z", date_updated: "2026-11-06T10:00:00.000Z" },
      { id: "i-foreign", organization: OTHER, title: "Elsewhere", body: "…", category: "c-foreign", status: "submitted", is_anonymous: false, is_hidden: false, support_count: 0, comment_count: 0, user_created: "uX", date_created: "2026-11-04T10:00:00.000Z", date_updated: "2026-11-04T10:00:00.000Z" },
    ],
    hoa_idea_supports: [{ id: "s-1", idea: "i-anon", organization: ORG, member: "mB", user: "uB", date_created: "2026-11-03T12:00:00.000Z" }],
    hoa_idea_events: [
      { id: "e-1", idea: "i-anon", organization: ORG, from_status: null, to_status: "submitted", note: null, actor: "uA", at: "2026-11-02T10:00:00.000Z" },
      { id: "e-2", idea: "i-anon", organization: ORG, from_status: "submitted", to_status: "under_review", note: "Looking", actor: "uBd", at: "2026-11-04T10:00:00.000Z" },
      { id: "e-3", idea: "i-named", organization: ORG, from_status: null, to_status: "submitted", note: null, actor: "uA", at: "2026-11-01T10:00:00.000Z" },
    ],
    hoa_idea_reports: [],
    hoa_ideas_images: [
      { id: "j-1", hoa_ideas_id: "i-named", directus_files_id: FILE.namedImg, sort: 1 },
      { id: "j-2", hoa_ideas_id: "i-anon", directus_files_id: FILE.anonImg, sort: 1 },
      { id: "j-3", hoa_ideas_id: "i-hidden", directus_files_id: FILE.hiddenImg, sort: 1 },
      { id: "j-4", hoa_ideas_id: "i-foreign", directus_files_id: FILE.foreignImg, sort: 1 },
    ],
    directus_files: Object.entries(FILE).map(([name, id]) => ({ id, type: "image/jpeg", description: "record-idea", filename_download: `${name}.jpg`, filesize: 1000, width: 640, height: 480 })),
    hoa_comments: [],
    hoa_reactions: [],
  };
}

// ── A small Directus ────────────────────────────────────────────────────────

const OPS = ["_eq", "_neq", "_in", "_nin", "_null", "_nnull", "_gte", "_lte", "_gt", "_lt", "_starts_with", "_nstarts_with"];
const isOp = (v: any) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).some((k) => OPS.includes(k));
const rawId = (v: any) => (v && typeof v === "object" && !Array.isArray(v) ? (v.id ?? null) : (v ?? null)); // an array is a JSON value

function related(db: Db, collection: string, field: string, value: any): any | null {
  const target = RELATIONS[collection]?.[field];
  if (!target) return null;
  const id = rawId(value);
  return id == null ? null : ((db[target] ?? []).find((r) => r.id === id) ?? null);
}

function compare(value: any, ops: Record<string, any>): boolean {
  const v = rawId(value);
  for (const [op, arg] of Object.entries(ops)) {
    if (op === "_eq" && v !== arg) return false;
    if (op === "_neq" && !(v != null && v !== arg)) return false; // SQL: a null never passes _neq
    if (op === "_in" && !(arg as any[]).includes(v)) return false;
    if (op === "_nin" && (arg as any[]).includes(v)) return false;
    if (op === "_null" && (arg ? v != null : v == null)) return false;
    if (op === "_nnull" && (arg ? v == null : v != null)) return false;
    if (op === "_gte" && !(v != null && String(v) >= String(arg))) return false;
    if (op === "_lte" && !(v != null && String(v) <= String(arg))) return false;
    if (op === "_gt" && !(v != null && String(v) > String(arg))) return false;
    if (op === "_lt" && !(v != null && String(v) < String(arg))) return false;
    if (op === "_starts_with" && !(v != null && String(v).startsWith(String(arg)))) return false;
    if (op === "_nstarts_with" && !(v != null && !String(v).startsWith(String(arg)))) return false; // SQL: a null never passes NOT LIKE
  }
  return true;
}

export function matches(db: Db, collection: string, row: any, filter: Record<string, any> | undefined): boolean {
  if (!filter) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "_or") {
      if (!(cond as any[]).some((f) => matches(db, collection, row, f))) return false;
      continue;
    }
    if (key === "_and") {
      if (!(cond as any[]).every((f) => matches(db, collection, row, f))) return false;
      continue;
    }
    if (isOp(cond)) {
      if (!compare(row?.[key], cond)) return false;
      continue;
    }
    // A relational filter: follow the relation.
    const target = RELATIONS[collection]?.[key];
    if (!target) throw new Error(`no relation ${collection}.${key} in the fixture`);
    const rel = related(db, collection, key, row?.[key]);
    if (!rel || !matches(db, target, rel, cond)) return false;
  }
  return true;
}

/** Dotted fields, expanded through RELATIONS. */
export function project(db: Db, collection: string, row: any, fields: readonly string[] | undefined): any {
  if (!fields || fields.includes("*")) return { ...row };
  const out: any = {};
  const nested = new Map<string, string[]>();
  for (const f of fields) {
    const [head, ...rest] = f.split(".");
    if (!rest.length) out[head!] = row?.[head!] ?? null;
    else nested.set(head!, [...(nested.get(head!) ?? []), rest.join(".")]);
  }
  for (const [head, sub] of nested) {
    const rel = related(db, collection, head, row?.[head]);
    out[head] = rel ? project(db, RELATIONS[collection]![head]!, rel, sub) : (row?.[head] == null ? null : row[head]);
  }
  return out;
}

function sortRows(rows: any[], sort: readonly string[] | undefined): any[] {
  if (!sort?.length) return rows;
  return rows.slice().sort((a, b) => {
    for (const s of sort) {
      const desc = s.startsWith("-");
      const k = desc ? s.slice(1) : s;
      const x = a?.[k];
      const y = b?.[k];
      if (x === y) continue;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""));
      return desc ? -c : c;
    }
    return 0;
  });
}

/** One batch spec, as readItemsBatch answers it. */
export function readSpec(db: Db, spec: any): any[] {
  const rows = (db[spec.collection] ?? []).filter((r) => matches(db, spec.collection, r, spec.filter));
  if (spec.count === "*") return [{ count: String(rows.length) }];
  const sorted = sortRows(rows, spec.sort);
  const limited = spec.limit && spec.limit > 0 ? sorted.slice(0, spec.limit) : sorted;
  return limited.map((r) => project(db, spec.collection, r, spec.fields));
}

export const sdkMock = () => ({
  createItem: (collection: string, data: any, query?: any) => ({ cmd: "create", collection, data, query }),
  createItems: (collection: string, data: any[], query?: any) => ({ cmd: "createMany", collection, data, query }),
  updateItem: (collection: string, id: string, data: any, query?: any) => ({ cmd: "update", collection, id, data, query }),
  updateItems: (collection: string, ids: string[], data: any, query?: any) => ({ cmd: "updateMany", collection, ids, data, query }),
  updateItemsBatch: (collection: string, items: any[]) => ({ cmd: "updateBatch", collection, items }),
  deleteItems: (collection: string, ids: any) => ({ cmd: "delete", collection, ids }),
  deleteItem: (collection: string, id: string) => ({ cmd: "delete", collection, ids: [id] }),
  deleteFiles: (ids: string[]) => ({ cmd: "delete", collection: "directus_files", ids }),
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  readFile: (id: string) => ({ cmd: "readFile", id }),
  uploadFiles: (form: FormData) => ({ cmd: "upload", form }),
  updateFile: (id: string, data: any) => ({ cmd: "update", collection: "directus_files", id, data }),
  readAssetArrayBuffer: (id: string) => ({ cmd: "asset", id }),
});

export interface IdeaState {
  who: Who;
  db: Db;
  /** Bytes added to each community's storage counter. */
  storage: Record<string, number>;
  /** Directus requests made, by command (reads by readItemsBatch count once per batch). */
  requests: string[];
  /** Fail the next create of this collection. */
  failCreate?: string | null;
  /** What `notifyUsers` was asked to send, in order. */
  notices?: any[];
  /** Entries handed to `writeAuditEntry`. */
  ledger?: any[];
  /** Fail the next ledger write. */
  failLedger?: boolean;
  /** Fail the next asset read (readAssetArrayBuffer). */
  failAsset?: boolean;
  /** Called with each Directus write or read command before it runs: a test's way to land a racing write. */
  beforeRequest?: ((cmd: any) => void) | null;
}

const STAMPED = new Set(["hoa_ideas", "hoa_comments", "hoa_idea_categories", "hoa_idea_supports", "hoa_idea_events", "hoa_idea_reports"]);
const duplicate = () => Object.assign(new Error("duplicate"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });

async function run(state: IdeaState, cmd: any): Promise<any> {
  const db = state.db;
  const table = (db[cmd.collection] ??= []);
  state.requests.push(`${cmd.cmd}:${cmd.collection ?? ""}`);
  state.beforeRequest?.(cmd);
  // Let a racing request read before this one writes.
  await Promise.resolve();
  const now = new Date().toISOString();
  const stamp = (row: any) => {
    if (!STAMPED.has(cmd.collection)) return row;
    if (cmd.collection === "hoa_ideas" || cmd.collection === "hoa_comments") row.user_created = TOKEN_USER; // special: user-created
    row.date_created ??= now;
    if (cmd.collection === "hoa_ideas") row.date_updated = now;
    return row;
  };
  switch (cmd.cmd) {
    case "create": {
      if (state.failCreate === cmd.collection) {
        state.failCreate = null;
        throw new Error(`create ${cmd.collection} failed`);
      }
      const row = stamp({ ...cmd.data });
      if (row.id && table.some((r) => r.id === row.id)) throw duplicate();
      row.id ??= `${cmd.collection}-${table.length + 1}-${Math.random().toString(36).slice(2, 7)}`;
      table.push(row);
      return project(db, cmd.collection, row, cmd.query?.fields);
    }
    case "createMany": {
      if (state.failCreate === cmd.collection) {
        state.failCreate = null;
        throw new Error(`create ${cmd.collection} failed`);
      }
      // One transaction: every row or none.
      const rows = cmd.data.map((d: any) => stamp({ ...d }));
      if (rows.some((r: any) => r.id && table.some((t) => t.id === r.id))) throw duplicate();
      rows.forEach((r: any, i: number) => (r.id ??= `${cmd.collection}-${table.length + 1 + i}`));
      table.push(...rows);
      return rows.map((r: any) => project(db, cmd.collection, r, cmd.query?.fields));
    }
    case "update": {
      const row = table.find((r) => r.id === cmd.id);
      if (!row) throw Object.assign(new Error("not found"), { statusCode: 404 });
      Object.assign(row, cmd.data);
      if (cmd.collection === "hoa_ideas") {
        row.date_updated = now;
        if (!("user_created" in cmd.data)) row.user_updated = TOKEN_USER;
      }
      return project(db, cmd.collection, row, cmd.query?.fields);
    }
    case "updateMany": {
      // By ids, or by a query (`{ filter, limit }`): a conditional write.
      const f = Array.isArray(cmd.ids) ? null : cmd.ids.filter;
      const hits = table.filter((r) => (f ? matches(db, cmd.collection, r, f) : cmd.ids.includes(r.id)));
      const rows = !Array.isArray(cmd.ids) && cmd.ids.limit > 0 ? hits.slice(0, cmd.ids.limit) : hits;
      rows.forEach((r) => Object.assign(r, cmd.data));
      return rows.map((r) => project(db, cmd.collection, r, cmd.query?.fields));
    }
    case "updateBatch": {
      for (const item of cmd.items) Object.assign(table.find((r) => r.id === item.id) ?? {}, item);
      return cmd.items;
    }
    case "delete": {
      const f = Array.isArray(cmd.ids) ? null : cmd.ids.filter;
      const hit = (r: any) => (f ? matches(db, cmd.collection, r, f) : cmd.ids.includes(r.id));
      const gone = new Set(table.filter(hit).map((r) => r.id));
      db[cmd.collection] = table.filter((r) => !hit(r));
      for (const [collection, field] of SET_NULL[cmd.collection] ?? []) {
        for (const r of db[collection] ?? []) if (gone.has(rawId(r[field]))) r[field] = null;
      }
      return null;
    }
    case "asset": {
      if (state.failAsset) {
        state.failAsset = false;
        throw new Error("asset read failed");
      }
      if (!(db.directus_files ?? []).some((f) => f.id === cmd.id)) throw Object.assign(new Error("not found"), { statusCode: 404 });
      return JPEG_BYTES.buffer.slice(JPEG_BYTES.byteOffset, JPEG_BYTES.byteOffset + JPEG_BYTES.length);
    }
    case "read":
      return readSpec(db, { collection: cmd.collection, ...cmd.query });
    case "readFile": {
      const file = (db.directus_files ?? []).find((f) => f.id === cmd.id);
      if (!file) throw Object.assign(new Error("not found"), { statusCode: 404 });
      return file;
    }
    case "upload": {
      const files = (db.directus_files ??= []);
      const file = cmd.form.get("file") as File;
      const row = {
        id: uuidOf(5000 + files.length),
        title: cmd.form.get("title"),
        description: cmd.form.get("description"),
        folder: cmd.form.get("folder"),
        type: file?.type ?? null,
        filename_download: file?.name ?? null,
        filesize: file?.size ?? 0,
      };
      files.push(row);
      return row;
    }
  }
  throw new Error(`unexpected command ${cmd.cmd}`);
}

/** The role context resolveRoleContext would give `who` (the fields ideas read). */
export function contextOf(who: Who, orgId: string) {
  const here = orgId === ORG && !!who.memberId;
  const active = here && who.status === "active";
  const admin = here && !!who.admin;
  return {
    orgId,
    membershipId: here ? who.memberId : null,
    active,
    residency: "none",
    hats: { admin, board: active && !!who.board, manager: active && !!who.feedback },
    areas: {
      feedback: { canWork: admin || (active && !!who.feedback), isNotified: false },
      projects: { canWork: admin || (active && !!who.projects), isNotified: false },
      meetings: { canWork: admin || (active && !!who.meetings), isNotified: false },
    },
  };
}

/** A minimal H3 event for a route. */
export const ev = (o: { params?: any; query?: any; body?: any; parts?: any[] }) => ({
  __params: o.params ?? {},
  __query: o.query ?? {},
  __body: o.body,
  __parts: o.parts,
});

export function stubIdeaGlobals(state: IdeaState) {
  const buckets = new Map<string, number>();
  const session = () => (state.who.userId ? { user: { id: state.who.userId, first_name: state.who.first_name, last_name: state.who.last_name } } : null);
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getRouterParam", (e: any, name: string) => e.__params[name]);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts ?? null);
  vi.stubGlobal("resolveOrgId", async (i: any) => {
    if (i.orgId) return String(i.orgId);
    return (state.db.hoa_organizations ?? []).find((o) => o.slug === i.slug)?.id ?? null;
  });
  vi.stubGlobal("requireUserSession", async () => {
    const s = session();
    if (!s) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return s;
  });
  vi.stubGlobal("getUserSession", async () => session() ?? {});
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    state.requests.push("batch+context");
    const context = contextOf(state.who, orgId);
    const rows = Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, readSpec(state.db, spec)]));
    return { context, allowed: context.active, rows };
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    state.requests.push("batch");
    return Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, readSpec(state.db, spec)]));
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: (cmd: any) => run(state, cmd) }));
  vi.stubGlobal("rateLimit", (key: string, max: number) => {
    const n = buckets.get(key) ?? 0;
    if (n >= max) return false;
    buckets.set(key, n + 1);
    return true;
  });
  vi.stubGlobal("ensureOrgStorage", async (orgId: string) => ({ rootId: `root-${orgId}`, map: { "records/ideas": `ideas-${orgId}` } }));
  vi.stubGlobal("enforceStorageLimit", async () => {});
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: ROLES.hoaAdmin, directusRolePropertyManager: ROLES.propertyManager } }));
  vi.stubGlobal("notifyUsers", async (opts: any) => {
    const recipients = [...new Set<string>(opts.recipientUserIds ?? [])].filter((u) => u !== opts.excludeUserId);
    (state.notices ??= []).push({ ...opts, recipientUserIds: recipients, subject: opts.bellCollapse ? opts.bellCollapse.subjectFor(1) : opts.subject });
    return { bell: recipients.length, push: 0, email: 0 };
  });
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    if (state.failLedger) {
      state.failLedger = false;
      throw new Error("ledger down");
    }
    (state.ledger ??= []).push(entry);
    return `audit-${state.ledger.length}`;
  });
  vi.stubGlobal("addOrgStorageUsage", async (orgId: string, bytes: number) => {
    state.storage[orgId] = (state.storage[orgId] ?? 0) + bytes;
  });
  return { resetRateLimit: () => buckets.clear() };
}
