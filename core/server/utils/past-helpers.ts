/**
 * The past books helper's routes (docs/spec-past-books.md §15 PB.11, §11).
 *
 *   - `listHelpers`: the grants, the active members who could be one, the
 *     board's switch for property managers, the warning.
 *   - `grantHelper`, `renewHelper`, `revokeHelper`: by admins, the President,
 *     the Treasurer and the Secretary (a property manager once the board
 *     allows). Only an active member with a login is granted: a grant creates,
 *     invites and emails no one. Each one writes a board-only ledger line under
 *     the granter's name.
 *   - `addRowNote`: a note on a past row, by whoever reads Past Years or a
 *     helper. A helper's note writes a ledger line under the helper's name.
 *   - `setManagersMayGrant`: the board's switch, one key in `modules`.
 *
 * Nothing here runs until PB.11's schema is there (`helpersReady`): the
 * writes answer 409 `not_ready`, the list answers `ready: false`.
 */
import type { H3Event } from "h3";
import { updateItem } from "@directus/sdk";
import { buildCollectionRulesChangedEntry, buildPastHelperEntry, buildPastHelperWorkEntry } from "#core/shared/ledger/entries";
import {
  DEFAULT_HELPER_DAYS, expiryFrom, GRANT_REFUSAL_TEXT, grantRefusal, HELPER_LEVEL_TEXT, HELPER_LEVELS, HELPER_WARNING, helperDays, helperStatus,
  MANAGER_PAST_HELPERS_KEY, managersMayGrantHelpers, MAX_ROW_NOTE, type HelperLevel,
} from "#core/shared/bank/past-helpers";
import { isPastRow } from "#core/shared/bank/row-lines";
import { ORG_GATE_KEY } from "#core/server/utils/addons";
import { bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { createAs } from "#core/server/utils/create-as";
import { loadFeatureOrg } from "#core/server/utils/features";
import { inOrgModulesQueue } from "#core/server/utils/org-modules-queue";
import { seatsOfMembers } from "#core/server/utils/money-approvals";
import { HELPER_FIELDS, helpersReady, pastBooksGate, refusePast, type PastBooksViewer } from "#core/server/utils/past-books";
import { rowYearOf } from "#core/server/utils/past-lines";
import { yearSpecs } from "#core/server/utils/past-year-rules";

// ── Names and answers ───────────────────────────────────────────────────────

export const ROW_NOTE_FIELDS = ["id", "row", "past_year", "note", "author", "helper", "date_created"] as const;

const personName = (m: any) => [m?.first_name, m?.last_name].filter(Boolean).join(" ") || null;

/** A login's name from the community's memberships (orgMembersSpec), or null. */
export function memberNameByUser(members: readonly any[]): (userId: string | null | undefined) => string | null {
  const byUser = new Map<string, string>();
  for (const m of members) {
    const u = bankRefId(m?.user);
    const n = personName(m);
    if (u && n && !byUser.has(u)) byUser.set(u, n);
  }
  return (userId) => (userId ? (byUser.get(userId) ?? null) : null);
}

export function rowNoteOut(n: Record<string, any>, nameOf: (u: string | null) => string | null) {
  return {
    id: String(n.id),
    note: String(n.note ?? ""),
    author: nameOf(bankRefId(n.author)) ?? "Someone",
    byHelper: !!bankRefId(n.helper),
    at: (n.date_created ?? null) as string | null,
  };
}

function actorOf(viewer: PastBooksViewer, members: readonly any[]) {
  const m = members.find((x: any) => bankRefId(x.user) === viewer.userId);
  return { userId: viewer.userId, name: personName(m) ?? "Someone", email: (m?.email ?? null) as string | null };
}

async function logged(entry: Parameters<typeof writeAuditEntry>[0]) {
  try {
    await writeAuditEntry(entry);
  } catch (e) {
    console.error("[past-helpers] ledger write failed:", e);
  }
}

const notReady = (): never => refusePast(409, "not_ready", "Past books helpers are not set up yet.");

const grantsSpec = (orgId: string) => ({
  pastHelpers: { collection: "past_helpers", fields: [...HELPER_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["-date_created"], limit: -1 },
});

function grantOut(g: Record<string, any>, members: readonly any[], now: Date) {
  const nameOf = memberNameByUser(members);
  const member = members.find((m) => String(m.id) === bankRefId(g.member));
  const level = ((HELPER_LEVELS as readonly string[]).includes(g.level) ? g.level : "read_note") as HelperLevel;
  return {
    id: String(g.id),
    memberId: bankRefId(g.member),
    name: personName(member) ?? "A former member",
    level,
    levelText: HELPER_LEVEL_TEXT[level],
    status: helperStatus(g, members, now),
    expiresAt: (g.expires_at ?? null) as string | null,
    grantedBy: nameOf(bankRefId(g.granted_by)),
    grantedAt: (g.date_created ?? null) as string | null,
    renewedAt: (g.renewed_at ?? null) as string | null,
    revokedAt: (g.revoked_at ?? null) as string | null,
    revokedBy: nameOf(bankRefId(g.revoked_by)),
  };
}

// ── The list ────────────────────────────────────────────────────────────────

/** Who has been a helper, who could be, and the board's switch. */
export async function listHelpers(event: H3Event, orgId: string) {
  const ready = helpersReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canGrant", "Past books helpers", { write: false, specs: ready ? grantsSpec(orgId) : {} });
  const members = (read.members ?? []) as any[];
  const now = new Date();
  const modules = (read[ORG_GATE_KEY]?.[0] as any)?.modules;
  return {
    ready,
    warning: HELPER_WARNING,
    defaultDays: DEFAULT_HELPER_DAYS,
    managersMayGrant: managersMayGrantHelpers(modules),
    // The board decides it: an admin or a board seat.
    canSetManagers: viewer.isAdmin || seatsOfMembers(members, orgId).some((s) => s.userId === viewer.userId),
    grants: ready ? (read.pastHelpers ?? []).map((g) => grantOut(g, members, now)) : [],
    // Only active members with a login can be granted.
    members: members
      .filter((m) => m.status === "active" && bankRefId(m.user) && bankRefId(m.user) !== viewer.userId)
      .map((m) => ({ id: String(m.id), name: personName(m) ?? "Member" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ── Grant, renew, take back ─────────────────────────────────────────────────

export async function grantHelper(event: H3Event, orgId: string, body: { memberId?: unknown; level?: unknown; days?: unknown; acknowledged?: unknown }) {
  if (!helpersReady()) notReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canGrant", "Granting a past books helper", { write: true, specs: grantsSpec(orgId) });
  if (body.acknowledged !== true) refusePast(400, "warning_not_acknowledged", HELPER_WARNING);
  const level = String(body.level ?? "read_note") as HelperLevel;
  if (!(HELPER_LEVELS as readonly string[]).includes(level)) refusePast(400, "bad_level", "Choose Read and note, or Read, note and suggest.");
  const days = helperDays(body.days);
  if (days == null) refusePast(400, "bad_days", "Choose between 1 and 365 days.");
  const members = (read.members ?? []) as any[];
  const now = new Date();
  const member = members.find((m) => String(m.id) === String(body.memberId ?? ""));
  const refusal = grantRefusal(member, read.pastHelpers ?? [], members, now);
  if (refusal) refusePast(refusal === "not_found" ? 404 : refusal === "already_helper" ? 409 : 422, refusal, GRANT_REFUSAL_TEXT[refusal]);

  const expiresAt = expiryFrom(now, days!);
  const made = await guardBank(() =>
    createAs<Record<string, any>>(
      "past_helpers",
      { organization: orgId, member: String(member.id), user: bankRefId(member.user), level, expires_at: expiresAt, granted_by: viewer.userId },
      viewer.userId,
      { query: { fields: [...HELPER_FIELDS] } },
    ),
  );
  await logged(
    buildPastHelperEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      change: "granted",
      grantId: String(made.id),
      memberId: String(member.id),
      helperName: personName(member) ?? "A member",
      levelText: HELPER_LEVEL_TEXT[level],
      expiresAt,
      actor: actorOf(viewer, members),
      occurredAt: now.toISOString(),
    }),
  );
  return { grant: grantOut(made, members, now) };
}

async function grantFor(event: H3Event, orgId: string, id: string, doing: string) {
  if (!helpersReady()) notReady();
  const { viewer, read } = await pastBooksGate(event, orgId, "canGrant", doing, { write: true, specs: grantsSpec(orgId) });
  const grant = (read.pastHelpers ?? []).find((g) => String(g.id) === id);
  if (!grant) refusePast(404, "not_found", "That helper is not in this community.");
  return { viewer, members: (read.members ?? []) as any[], grant: grant! };
}

/** A new end date, `days` from today (60 by default). A taken-back grant is not renewed: grant again. */
export async function renewHelper(event: H3Event, orgId: string, id: string, body: { days?: unknown }) {
  const { viewer, members, grant } = await grantFor(event, orgId, id, "Renewing a past books helper");
  const days = helperDays(body.days);
  if (days == null) refusePast(400, "bad_days", "Choose between 1 and 365 days.");
  const now = new Date();
  if (grant.revoked_at) refusePast(409, "revoked", "That access was taken back. Grant it again instead.");
  const member = members.find((m) => String(m.id) === bankRefId(grant.member));
  if (!member || member.status !== "active" || bankRefId(member.user) !== bankRefId(grant.user)) {
    refusePast(422, "not_active", GRANT_REFUSAL_TEXT.not_active);
  }
  const expiresAt = expiryFrom(now, days!);
  const patch = { expires_at: expiresAt, renewed_at: now.toISOString(), renewed_by: viewer.userId };
  await guardBank(() => getTypedDirectus().request(updateItem("past_helpers" as never, id as never, patch as never)));
  await logged(
    buildPastHelperEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      change: "renewed",
      grantId: id,
      memberId: bankRefId(grant.member),
      helperName: personName(member) ?? "A member",
      levelText: HELPER_LEVEL_TEXT[(grant.level as HelperLevel) ?? "read_note"] ?? HELPER_LEVEL_TEXT.read_note,
      expiresAt,
      actor: actorOf(viewer, members),
      occurredAt: now.toISOString(),
    }),
  );
  return { grant: grantOut({ ...grant, ...patch }, members, now) };
}

/** Ends the access at once. Taking back one already taken back does nothing. */
export async function revokeHelper(event: H3Event, orgId: string, id: string) {
  const { viewer, members, grant } = await grantFor(event, orgId, id, "Taking back a past books helper");
  const now = new Date();
  if (grant.revoked_at) return { grant: grantOut(grant, members, now), already: true };
  const patch = { revoked_at: now.toISOString(), revoked_by: viewer.userId };
  await guardBank(() => getTypedDirectus().request(updateItem("past_helpers" as never, id as never, patch as never)));
  const member = members.find((m) => String(m.id) === bankRefId(grant.member));
  await logged(
    buildPastHelperEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      change: "revoked",
      grantId: id,
      memberId: bankRefId(grant.member),
      helperName: personName(member) ?? "A member",
      levelText: HELPER_LEVEL_TEXT[(grant.level as HelperLevel) ?? "read_note"] ?? HELPER_LEVEL_TEXT.read_note,
      expiresAt: (grant.expires_at ?? null) as string | null,
      actor: actorOf(viewer, members),
      occurredAt: now.toISOString(),
    }),
  );
  return { grant: grantOut({ ...grant, ...patch }, members, now), already: false };
}

// ── Notes on rows ───────────────────────────────────────────────────────────

/** A note on one past row. It changes no figure; a closed year takes notes too. */
export async function addRowNote(event: H3Event, orgId: string, rowId: string, raw: unknown) {
  if (!helpersReady()) notReady();
  const note = typeof raw === "string" ? raw.trim() : "";
  if (!note) refusePast(400, "note_required", "Write the note.");
  if (note.length > MAX_ROW_NOTE) refusePast(400, "note_too_long", `Keep a note under ${MAX_ROW_NOTE.toLocaleString("en-US")} characters.`);
  const { viewer, read } = await pastBooksGate(event, orgId, "canNote", "Notes on past bank rows", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      row: { collection: "bank_transactions", fields: ["id", "date", "amount", "name", "merchant", "source", "removed_at"], filter: { organization: { _eq: orgId }, id: { _eq: rowId } }, limit: 1 },
    },
  });
  const row = read.row?.[0];
  if (!row || row.removed_at) refusePast(404, "not_found", "That row is not in this community's past bank rows.");
  if (!isPastRow({ date: String(row.date), source: row.source }, booksStartFrom(read))) refusePast(409, "after_start", "That row is not before your books start.");
  const year = (read.years ?? []).find((y) => Number(y.year) === rowYearOf(row.date, read));
  // Written as a helper only when that is why they are here.
  const asHelper = viewer.helper && !viewer.access.canRead ? viewer.helper : null;
  const made = await guardBank(() =>
    createAs<Record<string, any>>(
      "past_row_notes",
      { organization: orgId, row: String(row.id), past_year: year ? String(year.id) : null, note, author: viewer.userId, helper: asHelper?.id ?? null },
      viewer.userId,
      { query: { fields: [...ROW_NOTE_FIELDS] } },
    ),
  );
  const members = (read.members ?? []) as any[];
  if (asHelper) {
    await logged(
      buildPastHelperWorkEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        work: "noted",
        grantId: asHelper.id,
        rows: [{ id: String(row.id), date: String(row.date), name: String(row.name || row.merchant || "Bank row"), amount: Number(row.amount) }],
        note,
        actor: actorOf(viewer, members),
        occurredAt: new Date().toISOString(),
      }),
    );
  }
  return { rowId: String(row.id), note: rowNoteOut(made, memberNameByUser(members)) };
}

/** A helper's suggestions, under their name (the route calls it after `labelRows`). */
export async function logHelperSuggestions(orgId: string, viewer: PastBooksViewer, members: readonly any[], rows: ReadonlyArray<{ id: string; date: string; name: string; amount: number }>) {
  if (!viewer.helper || !rows.length) return;
  await logged(
    buildPastHelperWorkEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      work: "suggested",
      grantId: viewer.helper.id,
      rows,
      actor: actorOf(viewer, members),
      occurredAt: new Date().toISOString(),
    }),
  );
}

// ── The board's switch ──────────────────────────────────────────────────────

/** May a property manager grant helpers? An admin or a board seat decides; off unless set. */
export async function setManagersMayGrant(event: H3Event, orgId: string, on: boolean) {
  const session = await requireUserSession(event);
  await requireAdminOrBoardSeat(event, orgId);
  await requireAnyModule(event, orgId, ["payments", "funds"]);
  const { changed } = await inOrgModulesQueue(orgId, async () => {
    const org = await loadFeatureOrg(orgId);
    const stored = org.modules && typeof org.modules === "object" ? (org.modules as Record<string, unknown>) : {};
    if (managersMayGrantHelpers(stored) === on) return { modules: stored, changed: false };
    const next = { ...stored, [MANAGER_PAST_HELPERS_KEY]: on };
    await getTypedDirectus().request(updateItem("hoa_organizations" as never, orgId as never, { modules: next } as never));
    return { modules: next, changed: true };
  });
  if (changed) {
    await logged(
      buildCollectionRulesChangedEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        changes: [`property managers granting past books helpers ${on ? "off → on" : "on → off"}`],
        values: { [MANAGER_PAST_HELPERS_KEY]: on },
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: new Date().toISOString(),
        heading: "Past books helpers",
      }),
    );
  }
  return { managersMayGrant: on, changed };
}
