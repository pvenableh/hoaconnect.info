/**
 * The record groups Spotlight (⌘K) searches, and who may search each.
 *
 * Pure — no Directus, no H3 — so the gating and the filter shape are unit
 * tested (tests/shared/search.test.ts) and `GET /api/search` only runs it.
 *
 * WHO: every group names an `audience`. "staff" groups (people, homes, vendors,
 * projects, channels) link into /admin and stay staff-only: offering a member a
 * list of their neighbours' names would be a privacy leak. Members and Units
 * follow the directory page's own gate (`GET /api/org/directory`:
 * admin, the `directory` manager grant, or a `directory` helper area), handed
 * in as `viewer.works.directory`; a board seat or a manager without it finds
 * nobody. Vendors follow their page, /admin/vendors: admins only. "member" groups are
 * an allowlist, and each one's `scope` is the rule of the module that owns the
 * rows (meetingVisibleTo, document statuses, the caller's own requests and
 * charges). No new visibility rule is written here.
 *
 * ORG SCOPE: every filter carries `organization = orgId`. The route queries
 * with the admin token, so this filter is the ONLY thing between a caller and
 * another association's rows. `buildSearchFilter` always adds it; there is a
 * test that it cannot be omitted.
 */
import type { Actor, Capability } from "#core/shared/permissions";
import { hasCapability } from "#core/shared/permissions";
import { RESIDENCY_LABEL_FIELDS, residencyLabel } from "../members/residency";
import { meetingVisibleTo } from "../meetings/audience";
import { isRestrictedEmail } from "../email/web-access";
import { plainText, scoreFields, searchTerms, termVariants } from "./terms";
import type { SearchViewer } from "./viewer";

export type SearchGroupKey =
  | "members"
  | "units"
  | "vendors"
  | "documents"
  | "meetings"
  | "requests"
  | "projects"
  | "channels"
  | "my-requests"
  | "charges"
  | "rules"
  | "announcements";

export interface SearchHit {
  id: string;
  name: string;
  description: string;
  /** Org-relative path; the client prefixes the org slug. */
  to: string;
  /** A member hit's login (Directus user id), when they have one — what "Message …" needs. */
  userId?: string;
}

export interface SearchGroupResult {
  key: SearchGroupKey;
  label: string;
  icon: string;
  /** The org module that switches this group's app on; the client hides the group when it is off. */
  module?: string;
  items: SearchHit[];
}

type Row = Record<string, any>;

export interface SearchGroupDef {
  key: SearchGroupKey;
  label: string;
  icon: string;
  collection: string;
  module?: string;
  audience: "staff" | "member";
  /** A capability from the matrix, "admin" for association admins only, or the directory page's area gate. */
  requires?: Capability | "admin" | "area:directory";
  fields: string[];
  searchFields: string[];
  /** Conditions that go in the query itself (the caller's own rows, sent mail only). */
  where?: (userId: string) => Record<string, unknown>[];
  /** The owning module's rule for one row; null when this caller may not search the group. */
  scope: (viewer: SearchViewer) => ((row: Row) => boolean) | null;
  /** The field a row's recency is read from. */
  dateField?: string;
  toHit: (row: Row, viewer?: SearchViewer) => SearchHit;
}

const STAFF: Actor[] = [
  "admin",
  "board_president",
  "board_vp",
  "board_treasurer",
  "board_secretary",
  "board_member",
  "property_manager",
];

export const MIN_QUERY = 2;
/** Long enough for a whole question; only its words are searched for. */
export const MAX_QUERY = 200;
export const PER_GROUP = 5;
/** Rows read per group; ranking and the visibility rule run over these. */
export const FETCH_PER_GROUP = 20;

/**
 * Does what was typed into Spotlight read as a question for the assistant
 * rather than a name to find? A trailing "?", or a question word or modal at
 * the start ("how do I…", "who handles…", "can we…"). Spotlight then puts
 * "Ask the assistant" first and Enter asks; otherwise the row comes last and
 * Enter asks only when nothing else matched.
 */
const QUESTION_START =
  /^(who|what|when|where|why|how|which|whose|can|could|should|would|will|is|are|was|were|do|does|did|has|have|may|must|shall|tell me|show me|explain|summari[sz]e|draft|write|help)\b/i;
export function looksLikeQuestion(q: string): boolean {
  const t = q.trim();
  if (t.length < MIN_QUERY) return false;
  return t.endsWith("?") || QUESTION_START.test(t);
}

const join = (...parts: Array<string | null | undefined>) =>
  parts.filter((p) => p && String(p).trim()).join(" · ");

const shortDate = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : "");

const hasSeat = (viewer: SearchViewer) => viewer.active || viewer.admin;

/** A staff group's rule: the capability matrix decides the group, every row follows. */
const staffScope = (requires: Capability | "admin") => (viewer: SearchViewer) => {
  if (!isStaff(viewer.actors)) return null;
  const may = requires === "admin" ? viewer.admin : hasCapability([...viewer.actors], requires);
  return may ? () => true : null;
};

/** The directory page's rule, as the route answered it (searchViewerFrom's `directory`). */
const directoryScope = (viewer: SearchViewer) => (viewer.works.directory ? () => true : null);

/**
 * Where a person or unit hit opens. An admin gets the admin record; anyone
 * else the directory admitted gets /manage/directory searched for the hit,
 * the page that same gate opens (the /admin pages would refuse them).
 */
const directoryLink = (viewer: SearchViewer | undefined, adminPath: string, find: string) =>
  !viewer || viewer.admin ? adminPath : `/manage/directory?q=${encodeURIComponent(find)}`;

const money = (v: unknown) => `$${Number(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const ANNOUNCEMENT_TYPES = ["announcement", "newsletter", "notice"];

/** May this caller read this sent email: it went to everyone publicly, to them, or they send the community's mail. */
export const mayReadEmail = (row: Row, viewer: SearchViewer): boolean =>
  viewer.works.communications || !isRestrictedEmail(row) || viewer.sentToMe.has(String(row.id));

export const SEARCH_GROUPS: SearchGroupDef[] = [
  {
    key: "members",
    label: "Members",
    icon: "lucide:users-round",
    collection: "hoa_members",
    module: "directory",
    audience: "staff",
    requires: "area:directory",
    scope: directoryScope,
    fields: ["id", "first_name", "last_name", "email", "member_type", ...RESIDENCY_LABEL_FIELDS, "company", "user"],
    searchFields: ["first_name", "last_name", "email", "company", "phone"],
    toHit: (r, viewer) => ({
      id: String(r.id),
      name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email || "Member",
      description: join(r.email, residencyLabel(r)?.toLowerCase()),
      to: directoryLink(
        viewer,
        `/admin/members?member=${encodeURIComponent(String(r.id))}`,
        [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email || "",
      ),
      ...(r.user ? { userId: String(typeof r.user === "object" ? r.user.id : r.user) } : {}),
    }),
  },
  {
    key: "units",
    label: "Units",
    icon: "lucide:door-closed",
    collection: "hoa_units",
    module: "directory",
    audience: "staff",
    requires: "area:directory",
    scope: directoryScope,
    fields: ["id", "unit_number", "occupancy"],
    searchFields: ["unit_number"],
    toHit: (r, viewer) => ({
      id: String(r.id),
      name: `Unit ${r.unit_number ?? ""}`.trim(),
      description: join(r.occupancy),
      to: directoryLink(viewer, `/admin/units/${encodeURIComponent(String(r.id))}`, String(r.unit_number ?? "")),
    }),
  },
  {
    key: "vendors",
    label: "Vendors",
    icon: "lucide:contact",
    collection: "hoa_vendors",
    module: "vendors",
    audience: "staff",
    // Every hit opens /admin/vendors, an admin page (the "admin" middleware),
    // so a manager or board seat would only find dead links. Members have
    // their own /vendors page, read under Directus's show_to_members rule.
    requires: "admin",
    scope: staffScope("admin"),
    fields: ["id", "company", "name", "category", "email"],
    searchFields: ["company", "name", "email", "category"],
    toHit: (r) => ({
      id: String(r.id),
      name: r.company || r.name || "Vendor",
      description: join(r.company ? r.name : null, r.category),
      to: `/admin/vendors/${encodeURIComponent(String(r.id))}`,
    }),
  },
  {
    key: "documents",
    label: "Documents",
    icon: "lucide:file-text",
    collection: "hoa_documents",
    module: "documents",
    audience: "member",
    fields: ["id", "title", "date_published", "status"],
    dateField: "date_published",
    // The member Documents page lists what is published; its helpers see drafts too; an admin, all.
    scope: (viewer) =>
      hasSeat(viewer)
        ? (r) => viewer.admin || r.status === "published" || (viewer.works.documents && r.status === "draft")
        : null,
    searchFields: ["title"],
    toHit: (r, viewer) => ({
      id: String(r.id),
      name: r.title || "Document",
      description: shortDate(r.date_published),
      to: viewer && !viewer.admin ? `/documents/${encodeURIComponent(String(r.id))}` : "/admin/documents",
    }),
  },
  {
    key: "meetings",
    label: "Meetings",
    icon: "lucide:calendar-days",
    collection: "hoa_meetings",
    module: "meetings",
    audience: "member",
    fields: ["id", "title", "meeting_date", "location", "is_published", "target_audience"],
    dateField: "meeting_date",
    scope: (viewer) => (hasSeat(viewer) ? (r) => meetingVisibleTo(r, viewer.meeting) : null),
    searchFields: ["title", "location"],
    toHit: (r, viewer) => ({
      id: String(r.id),
      name: r.title || "Meeting",
      description: join(shortDate(r.meeting_date), r.location),
      to: !viewer || viewer.admin ? "/admin/meetings" : viewer.meeting.works ? "/manage/meetings" : "/meetings",
    }),
  },
  {
    key: "requests",
    label: "Requests",
    icon: "lucide:clipboard-list",
    collection: "hoa_requests",
    module: "requests",
    // Admin only: every hit opens /admin/requests/:id, which only an admin can
    // open. It used `violations:manage` (property managers and the "member"
    // board title), a capability checked nowhere else, so those hits were dead
    // links. docs/spec-delegation.md.
    audience: "staff",
    requires: "admin",
    scope: staffScope("admin"),
    dateField: "date_created",
    fields: ["id", "title", "type", "status", "description", "date_created"],
    searchFields: ["title", "description"],
    toHit: (r) => ({
      id: String(r.id),
      name: r.title || "Request",
      description: join(r.type, r.status),
      to: `/admin/requests/${encodeURIComponent(String(r.id))}`,
    }),
  },
  {
    key: "projects",
    label: "Projects",
    icon: "lucide:kanban-square",
    collection: "hoa_projects",
    module: "projects",
    audience: "staff",
    requires: "projects:read",
    scope: staffScope("projects:read"),
    fields: ["id", "title", "status", "description"],
    searchFields: ["title", "description"],
    toHit: (r) => ({
      id: String(r.id),
      name: r.title || "Project",
      description: join(r.status),
      to: `/admin/projects/${encodeURIComponent(String(r.id))}`,
    }),
  },
  {
    // Admins only: channel visibility is per-membership (private channels), and
    // the membership check lives in the channel routes, not in this table.
    key: "channels",
    label: "Channels",
    icon: "lucide:messages-square",
    collection: "hoa_channels",
    module: "channels",
    audience: "staff",
    requires: "admin",
    scope: staffScope("admin"),
    fields: ["id", "name", "slug", "description"],
    searchFields: ["name", "description"],
    toHit: (r) => ({
      id: String(r.id),
      name: r.name ? `#${r.name}` : "Channel",
      description: r.description || "",
      to: `/admin/channels/${encodeURIComponent(String(r.slug || r.id))}`,
    }),
  },
  {
    key: "my-requests",
    label: "Your requests",
    icon: "lucide:clipboard-list",
    collection: "hoa_requests",
    module: "requests",
    audience: "member",
    fields: ["id", "title", "type", "status", "description", "date_created"],
    searchFields: ["title", "description"],
    where: (userId) => [{ submitted_by: { _eq: userId } }],
    dateField: "date_created",
    // An admin already searches every request above.
    scope: (viewer) => (viewer.active && !viewer.admin ? () => true : null),
    toHit: (r) => ({
      id: String(r.id),
      name: r.title || "Request",
      description: join(r.type, r.status),
      to: `/requests/${encodeURIComponent(String(r.id))}`,
    }),
  },
  {
    key: "charges",
    label: "Your charges",
    icon: "lucide:receipt",
    collection: "payment_requests",
    module: "payments",
    audience: "member",
    fields: ["id", "title", "description", "status", "amount", "due_date"],
    searchFields: ["title", "description"],
    where: (userId) => [{ member: { user: { _eq: userId } } }, { status: { _neq: "draft" } }],
    dateField: "due_date",
    scope: (viewer) => (viewer.active ? () => true : null),
    toHit: (r) => ({
      id: String(r.id),
      name: r.title || "Charge",
      description: join(money(r.amount), r.due_date ? `due ${shortDate(r.due_date)}` : null, r.status === "paid" ? "paid" : null),
      to: "/payments",
    }),
  },
  {
    key: "rules",
    label: "Rules",
    icon: "lucide:scale",
    collection: "hoa_governance",
    module: "rules",
    audience: "member",
    fields: ["id", "title", "section_number", "summary", "content", "effective_date"],
    searchFields: ["title", "section_number", "summary", "content"],
    where: () => [{ status: { _eq: "published" } }],
    dateField: "effective_date",
    scope: (viewer) => (hasSeat(viewer) ? () => true : null),
    toHit: (r) => ({
      id: String(r.id),
      name: [r.section_number, r.title].filter(Boolean).join(" ") || "Rule",
      description: plainText(r.summary).slice(0, 80),
      to: "/rules",
    }),
  },
  {
    key: "announcements",
    label: "Announcements",
    icon: "lucide:megaphone",
    collection: "hoa_emails",
    module: "email",
    audience: "member",
    fields: ["id", "subject", "content", "sent_at", "web_slug", "visibility", "recipient_filter"],
    searchFields: ["subject", "content"],
    where: () => [{ status: { _eq: "sent" } }, { email_type: { _in: ANNOUNCEMENT_TYPES } }],
    dateField: "sent_at",
    scope: (viewer) => (hasSeat(viewer) ? (r) => mayReadEmail(r, viewer) : null),
    toHit: (r) => ({
      id: String(r.id),
      name: r.subject || "Announcement",
      description: shortDate(r.sent_at),
      to: `/announcements/email/${encodeURIComponent(String(r.web_slug || r.id))}`,
    }),
  },
];

export const isStaff = (actors: Iterable<Actor>) => [...actors].some((a) => STAFF.includes(a));

/** The groups this caller may search, each decided by its own `scope`. */
export function searchGroupsFor(viewer: SearchViewer): SearchGroupDef[] {
  return SEARCH_GROUPS.filter((g) => g.scope(viewer) !== null);
}

/** Trimmed and bounded; null when too short to be worth a round trip. */
export function normalizeQuery(raw: unknown): string | null {
  const q = String(raw ?? "").trim().slice(0, MAX_QUERY);
  return q.length >= MIN_QUERY ? q : null;
}

/** Any of `fields` containing any way of writing any of `terms`. */
export function anyTermFilter(fields: readonly string[], terms: readonly string[]) {
  const variants = [...new Set(terms.flatMap(termVariants))];
  return { _or: variants.flatMap((v) => fields.map((f) => ({ [f]: { _icontains: v } }))) };
}

/** Directus filter: the org scope, the group's own conditions, and every term in some search field. */
export function buildSearchFilter(def: SearchGroupDef, orgId: string, q: string, userId = "") {
  if (def.where && !userId) throw new Error(`search group ${def.key} needs the caller`);
  return {
    _and: [
      { organization: { _eq: orgId } },
      ...(def.where?.(userId) ?? []),
      ...searchTerms(q).map((t) => anyTermFilter(def.searchFields, [t])),
    ] as Record<string, any>[],
  };
}

/** One group's hits from the rows read for it: the owning module's rule, then rank, then the top few. */
export function groupHits(def: SearchGroupDef, rows: readonly Row[], viewer: SearchViewer, q: string, now = new Date()): SearchHit[] {
  const keep = def.scope(viewer);
  if (!keep) return [];
  const terms = searchTerms(q);
  return (rows ?? [])
    .filter(keep)
    .flatMap((row) => {
      const score = scoreFields(
        def.searchFields.map((f) => (row[f] == null ? null : plainText(String(row[f])))),
        terms,
        { date: def.dateField ? row[def.dateField] : null, now },
      );
      return score === null ? [] : [{ row, score }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, PER_GROUP)
    .map(({ row }) => def.toHit(row, viewer));
}

/**
 * Order destinations for a typed query: an exact label first, then labels that
 * start with it, then labels that contain it, then descriptions only. Within a rank the shorter
 * label first, then the order given. Pure; the list is the caller's (Spotlight's "Go to").
 */
export function rankDestinations<T extends { label: string; description?: string | null }>(
  list: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...list];
  const score = (d: T): number | null => {
    const label = d.label.toLowerCase();
    if (label === q) return 0;
    if (label.startsWith(q)) return 1;
    if (label.split(/[\s&/-]+/).some((w) => w.startsWith(q))) return 2;
    if (label.includes(q)) return 3;
    if (d.description?.toLowerCase().includes(q)) return 4;
    return null;
  };
  return list
    .map((d, i) => ({ d, i, s: score(d) }))
    .filter((x): x is { d: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.d.label.length - b.d.label.length || a.i - b.i)
    .map((x) => x.d);
}
