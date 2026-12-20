/**
 * An in-memory community for the decision routes (docs/spec-decisions.md):
 * a ballot and some polls, owners, a tenant, an ended owner, a board seat with
 * no residency, a manager on a grant, and an outsider. `stubDecisionGlobals`
 * stands in for Nitro's auto-imports: the role context and its batch read, the
 * app-token Directus client (with the `user-created` stamp on vote rows and a
 * duplicate-id error), and notifyUsers.
 */
import { vi } from "vitest";
import { readSpec as readIdeaSpec } from "./ideas-db";

export const ORG = "org-1";
export const OTHER = "org-2";
export const FUTURE = "2099-01-01T00:00:00.000Z";
export const PAST = "2020-01-01T00:00:00.000Z";
/** The user Directus stamps on a create made with the app's token. */
export const TOKEN_USER = "app-token-user";

export interface Who {
  userId: string | null;
  memberId: string | null;
  first_name?: string;
  last_name?: string;
  active: boolean;
  residency: "owner" | "tenant" | "none";
  admin?: boolean;
  board?: boolean;
  feedback?: boolean;
  /** hoa_member_units rows: [unit, member_type, end_date] */
  links?: Array<[string, "owner" | "tenant", string | null]>;
}

export const WHO = {
  ownerA: { userId: "uA", memberId: "mA", first_name: "Jane", last_name: "Ames", active: true, residency: "owner", links: [["U1", "owner", null]] },
  ownerB: { userId: "uB", memberId: "mB", first_name: "Bo", last_name: "Bell", active: true, residency: "owner", links: [["U1", "owner", null]] },
  /** Owns U2 and U3 (U3 is not on the ballot). */
  ownerC: { userId: "uC", memberId: "mC", first_name: "Cy", last_name: "Cole", active: true, residency: "owner", links: [["U2", "owner", null], ["U3", "owner", null]] },
  /** Owns U1 and U2: picks the unit. */
  ownerTwo: { userId: "uD", memberId: "mD", first_name: "Di", last_name: "Dow", active: true, residency: "owner", links: [["U1", "owner", null], ["U2", "owner", null]] },
  tenant: { userId: "uT", memberId: "mT", first_name: "Ty", last_name: "Tran", active: true, residency: "tenant", links: [["U1", "tenant", null]] },
  endedOwner: { userId: "uE", memberId: "mE", first_name: "Ed", last_name: "End", active: true, residency: "none", links: [["U1", "owner", "2021-01-01"]] },
  board: { userId: "uBd", memberId: "mBd", first_name: "Bea", last_name: "Board", active: true, residency: "none", board: true },
  admin: { userId: "uAd", memberId: "mAd", first_name: "Al", last_name: "Admin", active: true, residency: "none", admin: true },
  manager: { userId: "uM", memberId: "mM", first_name: "Mo", last_name: "Mgr", active: true, residency: "none", feedback: true },
  outsider: { userId: "uX", memberId: null, active: false, residency: "none" },
  nobody: { userId: null, memberId: null, active: false, residency: "none" },
} satisfies Record<string, Who>;

export type Db = Record<string, any[]>;

const opts = (poll: string) => [
  { id: `${poll}-oa`, poll, organization: ORG, key: "a", sort: 1, label: "Option A" },
  { id: `${poll}-ob`, poll, organization: ORG, key: "b", sort: 2, label: "Option B" },
];

export function decisionsDb(): Db {
  const members = Object.values(WHO as Record<string, Who>)
    .filter((w) => w.memberId)
    .map((w) => ({
      id: w.memberId,
      user: w.userId,
      organization: ORG,
      status: w.active ? "active" : "inactive",
      first_name: w.first_name ?? null,
      last_name: w.last_name ?? null,
    }));
  const links = Object.values(WHO as Record<string, Who>).flatMap((w) =>
    (w.links ?? []).map(([unit, member_type, end_date]) => ({ unit_id: unit, member_type, end_date, member_id: w.memberId }))
  );
  return {
    hoa_polls: [
      { id: "ballot", kind: "ballot", status: "open", title: "Elevator interiors", organization: ORG, closes_at: FUTURE, weighting: "unit", eligible_units: 2, eligible_weight: "2" },
      { id: "poll", kind: "poll", status: "open", title: "Repaint the fence?", organization: ORG, target_audience: "all", closes_at: FUTURE, options: [] },
      { id: "multi", kind: "poll", status: "open", title: "Which days?", organization: ORG, target_audience: "all", allow_multiple: true, closes_at: FUTURE },
      { id: "owners", kind: "poll", status: "open", title: "Owners only", organization: ORG, target_audience: "owners", closes_at: FUTURE },
      { id: "late", kind: "poll", status: "open", title: "Past its deadline", organization: ORG, target_audience: "all", closes_at: PAST },
      { id: "closed", kind: "poll", status: "closed", title: "Closed poll", organization: ORG, target_audience: "all" },
      { id: "afterclose", kind: "poll", status: "open", title: "Results at close", organization: ORG, target_audience: "all", results_visibility: "after_close", closes_at: FUTURE },
      { id: "draft", kind: "poll", status: "draft", title: "Draft", organization: ORG, target_audience: "all" },
      { id: "foreign", kind: "poll", status: "open", title: "Elsewhere", organization: OTHER, target_audience: "all" },
      // Options still only in the JSON list (made before hoa_poll_options): read from there.
      { id: "legacy", kind: "poll", status: "open", title: "Legacy", organization: ORG, target_audience: "all", options: [{ id: "o1", label: "Yes" }, { id: "o2", label: "No" }] },
    ],
    hoa_poll_options: ["ballot", "poll", "multi", "owners", "late", "closed", "afterclose", "draft"].flatMap(opts),
    hoa_poll_votes: [],
    hoa_poll_eligible_units: [
      { poll: "ballot", organization: ORG, unit: "U1", unit_number: "1A", weight: "1" },
      { poll: "ballot", organization: ORG, unit: "U2", unit_number: "2B", weight: "1" },
    ],
    hoa_poll_vote_log: [],
    hoa_members: members,
    hoa_member_units: links,
    hoa_organizations: [{ id: ORG, slug: "oak", name: "Oak Court" }, { id: OTHER, slug: "elm", name: "Elm Row" }],
    // U1–U3 are owned; U4 is active with no owner on file; U5 is inactive.
    hoa_units: [
      { id: "U1", organization: ORG, unit_number: "1A", status: "active", voting_weight: null },
      { id: "U2", organization: ORG, unit_number: "2B", status: "active", voting_weight: null },
      { id: "U3", organization: ORG, unit_number: "10C", status: "active", voting_weight: null },
      { id: "U4", organization: ORG, unit_number: "3D", status: "active", voting_weight: null },
      { id: "U5", organization: ORG, unit_number: "5E", status: "inactive", voting_weight: null },
    ],
  };
}

export const sdkMock = () => ({
  createItem: (collection: string, data: any) => ({ cmd: "create", collection, data }),
  createItems: (collection: string, data: any[]) => ({ cmd: "createMany", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ cmd: "update", collection, id, data }),
  deleteItems: (collection: string, ids: string[]) => ({ cmd: "delete", collection, ids }),
  readItems: (collection: string, query: any) => ({ cmd: "read", collection, query }),
  deleteItem: (collection: string, id: string) => ({ cmd: "delete", collection, ids: [id] }),
  deleteFiles: (ids: string[]) => ({ cmd: "delete", collection: "directus_files", ids }),
  updateFile: (id: string, data: any) => ({ cmd: "update", collection: "directus_files", id, data }),
  uploadFiles: (form: FormData) => ({ cmd: "upload", form }),
  readFile: (id: string) => ({ cmd: "readFile", id }),
});

const memberById = (db: Db, id: unknown) => db.hoa_members!.find((m) => m.id === id) ?? null;
const ofPoll = (db: Db, collection: string, spec: any) =>
  (db[collection] ?? []).filter((r) => r.poll === spec.filter.poll?._eq && r.organization === spec.filter.organization?._eq);

/** The role context resolveRoleContext would give `who` (the fields decisions read). */
function contextOf(who: Who) {
  return {
    orgId: ORG,
    membershipId: who.memberId,
    active: who.active,
    residency: who.residency,
    hats: { admin: !!who.admin, board: !!who.board, manager: !!who.feedback },
    areas: { feedback: { canWork: !!(who.admin || who.feedback), isNotified: false } },
  };
}

/** Rows for the specs the decision routes batch (decision-reads.ts). */
function readSpecs(db: Db, who: Who, specs: Record<string, any>): Record<string, any[]> {
  const out: Record<string, any[]> = {};
  for (const [key, spec] of Object.entries(specs)) {
    switch (spec.collection) {
      case "hoa_polls": {
        const f = spec.filter;
        out[key] = db.hoa_polls!.filter(
          (p) =>
            (f.id?._eq === undefined || p.id === f.id._eq) &&
            (f.id?._in === undefined || f.id._in.includes(p.id)) &&
            (f.organization?._eq === undefined || p.organization === f.organization._eq) &&
            (f.cover_image?._eq === undefined || p.cover_image === f.cover_image._eq)
        );
        // `cover_image.filesize` expands the cover, as Directus does.
        if (spec.fields?.includes("cover_image.filesize")) {
          out[key] = out[key].map((p) => ({
            ...p,
            cover_image: p.cover_image ? ((db.directus_files ?? []).find((x) => x.id === p.cover_image) ?? { id: p.cover_image }) : null,
          }));
        }
        break;
      }
      case "hoa_poll_options_images":
      case "hoa_poll_options_attachments": {
        // By the option's decision (decisionFileSpecs), or by the file (mayOpenDecisionFile).
        const f = spec.filter;
        const optionOf = (id: string) => (db.hoa_poll_options ?? []).find((o) => o.id === id) ?? null;
        out[key] = (db[spec.collection] ?? [])
          .filter((j) => {
            const o = optionOf(j.hoa_poll_options_id);
            if (f.directus_files_id) return j.directus_files_id === f.directus_files_id._eq;
            const of = f.hoa_poll_options_id;
            return !!o && o.poll === of.poll._eq && o.organization === of.organization._eq;
          })
          .map((j) => {
            const o = optionOf(j.hoa_poll_options_id);
            const poll = o ? db.hoa_polls!.find((p) => p.id === o.poll) ?? null : null;
            const file = (db.directus_files ?? []).find((x) => x.id === j.directus_files_id) ?? { id: j.directus_files_id };
            return f.directus_files_id
              ? { hoa_poll_options_id: o ? { organization: o.organization, poll: poll ? { id: poll.id, organization: poll.organization } : null } : null }
              : { ...j, directus_files_id: file };
          });
        break;
      }
      case "hoa_poll_votes":
        out[key] = ofPoll(db, "hoa_poll_votes", spec).map((v) => ({ ...v, cast_by: memberById(db, v.cast_by) }));
        break;
      case "hoa_poll_vote_log":
        out[key] = ofPoll(db, "hoa_poll_vote_log", spec).map((l) => ({ ...l, member: memberById(db, l.member) }));
        break;
      case "hoa_poll_options":
      case "hoa_poll_eligible_units":
        out[key] = ofPoll(db, spec.collection, spec);
        break;
      case "hoa_units":
        out[key] = (db.hoa_units ?? []).filter(
          (u) => u.organization === spec.filter.organization?._eq && (!spec.filter.status || u.status === spec.filter.status._eq)
        );
        break;
      case "hoa_member_units": {
        // The open route's owner links: units of the org (active), owner links, with the member's status.
        const unitOk = (id: string) => {
          const u = (db.hoa_units ?? []).find((x) => x.id === id);
          const f = spec.filter.unit_id ?? {};
          return !!u && u.organization === f.organization?._eq && (!f.status || u.status === f.status._eq);
        };
        out[key] = db.hoa_member_units!
          .filter((l) => unitOk(l.unit_id) && spec.filter.member_type?._in?.includes(l.member_type))
          .map((l) => ({ ...l, member_id: { status: memberById(db, l.member_id)?.status ?? null } }));
        break;
      }
      case "hoa_organizations":
        out[key] = (db.hoa_organizations ?? []).filter((o) => o.id === spec.filter.id?._eq);
        break;
      case "hoa_members":
        out[key] = db.hoa_members!
          .filter((m) => m.user === who.userId && m.organization === ORG)
          .map((m) => ({ ...m, units: db.hoa_member_units!.filter((l) => l.member_id === m.id) }));
        break;
      case "hoa_comments": {
        const f = spec.filter;
        out[key] = (db.hoa_comments ?? []).filter(
          (c) =>
            c.organization === f.organization?._eq &&
            c.target_collection === f.target_collection?._eq &&
            c.target_id === f.target_id?._eq &&
            c.status !== "deleted" &&
            (!f.id || c.id === f.id._eq)
        );
        break;
      }
      case "hoa_ideas":
      case "hoa_idea_supports":
      case "hoa_board_approvals":
        // The ideas a decision came from (the open route, the decision's read): the ideas fixture's generic reader.
        out[key] = readIdeaSpec(db, spec);
        break;
      default:
        throw new Error(`unexpected read of ${spec.collection}`);
    }
  }
  return out;
}

export interface DecisionState {
  who: Who;
  db: Db;
  notified: any[];
  /** Ledger rows written (writeAuditEntry). */
  audited?: any[];
  /** Reminder events announced (notifyReminderEvent): [orgId, entity, stage]. */
  announced?: any[];
  /** Fail the next update of a vote row (the `user` write). */
  failUserWrite?: boolean;
  /** Bytes added to each community's storage counter. */
  storage?: Record<string, number>;
}

const duplicate = () => Object.assign(new Error("duplicate"), { errors: [{ extensions: { code: "RECORD_NOT_UNIQUE" } }] });

/** Run one SDK command against the db. */
async function run(state: DecisionState, cmd: any): Promise<any> {
  const db = state.db;
  const table = (db[cmd.collection] ??= []);
  // Let a racing request read before this one writes.
  await Promise.resolve();
  switch (cmd.cmd) {
    case "create": {
      const row = { ...cmd.data };
      if (cmd.collection === "hoa_poll_votes") {
        if (table.some((r) => r.id === row.id)) throw duplicate();
        row.user = TOKEN_USER; // special: user-created, whatever the payload said
        row.date_created = new Date().toISOString();
      }
      row.id ??= `${cmd.collection}-${table.length + 1}`;
      table.push(row);
      return row;
    }
    case "createMany":
      return cmd.data.map((d: any, i: number) => {
        const row = { id: `${cmd.collection}-${table.length + 1 + i}`, ...d };
        return row;
      }).map((row: any) => (table.push(row), row));
    case "update": {
      const row = table.find((r) => r.id === cmd.id);
      if (!row) throw Object.assign(new Error("not found"), { statusCode: 404 });
      if (cmd.collection === "hoa_poll_votes" && "user" in cmd.data && state.failUserWrite) {
        state.failUserWrite = false;
        throw new Error("user write failed");
      }
      Object.assign(row, cmd.data);
      return row;
    }
    case "delete": {
      // By keys, or by a query (`{ filter }`: organization, target_collection, target_id._in).
      const f = Array.isArray(cmd.ids) ? null : cmd.ids.filter;
      const hit = (r: any) =>
        f
          ? r.organization === f.organization?._eq && r.target_collection === f.target_collection?._eq && f.target_id?._in.includes(r.target_id)
          : cmd.ids.includes(r.id);
      const gone = table.filter(hit).map((r) => r.id);
      db[cmd.collection] = table.filter((r) => !hit(r));
      // The file junctions go with their option (CASCADE).
      if (cmd.collection === "hoa_poll_options") {
        for (const j of ["hoa_poll_options_images", "hoa_poll_options_attachments"]) {
          db[j] = (db[j] ?? []).filter((r) => !gone.includes(r.hoa_poll_options_id));
        }
      }
      return null;
    }
    case "readFile": {
      const file = (db.directus_files ?? []).find((f) => f.id === cmd.id);
      if (!file) throw Object.assign(new Error("not found"), { statusCode: 404 });
      return file;
    }
    case "upload": {
      const files = (db.directus_files ??= []);
      const file = cmd.form.get("file") as File;
      const row = {
        id: `00000000-0000-4000-8000-${String(files.length + 1).padStart(12, "0")}`,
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
    case "read": {
      if (cmd.collection === "hoa_polls") {
        // closeDueDecisions: open, with a closes_at at or before asOf.
        const f = cmd.query.filter;
        const org = f.organization?._eq ?? null;
        const slug = f.organization?.slug?._eq ?? null;
        const orgOf = (id: string) => (db.hoa_organizations ?? []).find((o) => o.id === id);
        return table
          .filter((p) => p.status === f.status._eq && p.closes_at && p.closes_at <= f.closes_at._lte)
          .filter((p) => (!org || p.organization === org) && (!slug || orgOf(p.organization)?.slug === slug))
          .sort((a, b) => String(a.closes_at).localeCompare(String(b.closes_at)))
          .slice(0, cmd.query.limit)
          .map((p) => ({ id: p.id, organization: p.organization }));
      }
      if (cmd.collection === "hoa_comments") return readSpecs(db, state.who, { c: { collection: "hoa_comments", filter: cmd.query.filter } }).c;
      if (cmd.collection !== "hoa_member_units") throw new Error(`unexpected read of ${cmd.collection}`);
      const f = cmd.query.filter;
      return table
        .filter((l) => l.unit_id === f.unit_id._eq && f.member_type._in.includes(l.member_type))
        .map((l) => ({ ...l, member_id: memberById(db, l.member_id) }))
        .filter((l) => l.member_id?.organization === f.member_id.organization._eq && l.member_id?.status === f.member_id.status._eq);
    }
  }
}

/** A minimal H3 event for a route. */
export const ev = (o: { params?: any; query?: any; body?: any; parts?: any[] }) => ({
  __params: o.params ?? {},
  __query: o.query ?? {},
  __body: o.body,
  __parts: o.parts,
});

export async function stubDecisionGlobals(state: DecisionState) {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("getQuery", (e: any) => e.__query);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("getRouterParam", (e: any, name: string) => e.__params[name]);
  vi.stubGlobal("resolveOrgId", async (i: any) => String(i.orgId ?? ""));
  vi.stubGlobal("requireUserSession", async () => {
    if (!state.who.userId) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { user: { id: state.who.userId, first_name: state.who.first_name, last_name: state.who.last_name } };
  });
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    const who = state.who;
    const live = orgId === ORG && who.active;
    const context = live ? contextOf(who) : { ...contextOf({ ...who, active: false, residency: "none", admin: false, board: false, feedback: false }) };
    return { context, allowed: live, rows: readSpecs(state.db, who, specs) };
  });
  vi.stubGlobal("getTypedDirectus", () => ({ request: (cmd: any) => run(state, cmd) }));
  vi.stubGlobal("notifyUsers", async (o: any) => {
    state.notified.push(o);
    return { bell: o.recipientUserIds.length, push: 0, email: 0 };
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => readSpecs(state.db, state.who, specs));
  // Record uploads (private-uploads.ts): the community's folders and storage counter.
  vi.stubGlobal("ensureOrgStorage", async (orgId: string) => ({ rootId: `root-${orgId}`, map: { "records/decisions": `decisions-${orgId}` } }));
  vi.stubGlobal("enforceStorageLimit", async () => {});
  vi.stubGlobal("addOrgStorageUsage", async (orgId: string, bytes: number) => {
    (state.storage ??= {})[orgId] = (state.storage[orgId] ?? 0) + bytes;
  });
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts ?? null);
  vi.stubGlobal("writeAuditEntry", async (entry: any) => {
    (state.audited ??= []).push(entry);
    return `audit-${state.audited.length}`;
  });
  vi.stubGlobal("notifyReminderEvent", async (...args: unknown[]) => {
    (state.announced ??= []).push(args);
    return null;
  });

  // Nitro auto-imports the server utils; the tests import the real ones.
  const reads = await import("#core/server/utils/decision-reads");
  const votes = await import("#core/server/utils/decision-votes");
  const close = await import("#core/server/utils/decision-close");
  const files = await import("#core/server/utils/decision-files");
  for (const [name, fn] of Object.entries({ ...reads, ...votes, ...close, ...files })) {
    if (typeof fn === "function") vi.stubGlobal(name, fn);
  }
}
