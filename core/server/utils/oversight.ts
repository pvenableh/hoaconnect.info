/**
 * The settings screen's server half (docs/spec-month-close.md §7; package Y.3): read who holds which
 * grant, change them. Rows are ended, never deleted, so who could do what on any day can be shown.
 * The app's client reads and writes (no role has a permission row on these collections).
 * The Community Ledger has no event type for a grant change (adding one is a schema change), so
 * `given_by`, `given_at`, `ended_by` and `ended_at` on the rows are the record.
 */
import * as sdk from "@directus/sdk";
import { OVERSIGHT_GRANTS, grantsOf, type GrantRows, type OversightGrantName, type OversightPerson } from "../../shared/ledger/close/grants";
import { diffHolder, grantHistory, materializeDefaults, setKeyOf, withBooksView } from "../../shared/ledger/close/oversight-settings";
import { CloseRefusal, type CloseContext } from "./month-close";
import type { LedgerClient } from "./ledger-writer";

const readItems = (...a: unknown[]) => (sdk as any).readItems(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const readAll = async (c: LedgerClient, collection: string, query: Record<string, unknown>): Promise<any[]> => ((await c.request(readItems(collection, { limit: -1, ...query }))) ?? []) as any[];

export interface OversightHolder {
  kind: "person" | "group";
  id: string;
  name: string;
  /** Plain words: "Board member", "Treasurer", or null. */
  title: string | null;
  grants: OversightGrantName[];
  set: string | null;
  members?: { id: string; name: string }[];
  /** True while the holder's grants are the defaults, not rows. */
  fromDefaults: boolean;
}
export interface OversightView {
  holders: OversightHolder[];
  /** Everyone who could be given a grant and holds none yet. */
  candidates: { id: string; name: string; title: string | null }[];
  usingDefaults: boolean;
  /** Who was given or lost which right and when, newest first (spec §7.1). */
  history: { text: string; at: string }[];
}

const TITLE_WORDS: Record<string, string> = { president: "President", vice_president: "Vice president", treasurer: "Treasurer", secretary: "Secretary", director: "Board member" };
const fullName = (m: any) => [m.first_name, m.last_name].filter(Boolean).join(" ").trim() || "Member";

export async function loadOversight(client: LedgerClient, ctx: CloseContext): Promise<OversightView> {
  const org = { organization: { _eq: ctx.orgId } };
  const members = await readAll(client, "hoa_members", { fields: ["id", "first_name", "last_name", "status", "user"], filter: { ...org, status: { _eq: "active" } } });
  const nameOf = new Map(members.map((m) => [String(m.id), fullName(m)]));
  const groups = (await readAll(client, "oversight_groups", { fields: ["id", "name", "ended_at"], filter: { ...org, ended_at: { _null: true } } })) as any[];
  const groupMembers = groups.length ? await readAll(client, "oversight_group_members", { fields: ["group", "member", "ended_at"], filter: { ...org, ended_at: { _null: true } } }) : [];
  const usingDefaults = !ctx.rows.grants.length;
  const holders: OversightHolder[] = [];
  const titleOf = (p: OversightPerson) => {
    const t = p.boardTitles.find((x) => x && TITLE_WORDS[x]);
    return t ? TITLE_WORDS[t]! : p.managerWithBilling ? "Manager" : null;
  };
  const rows: GrantRows = ctx.rows;
  for (const p of ctx.people) {
    // Direct grants only: what a group gives shows under the group.
    const g = usingDefaults
      ? OVERSIGHT_GRANTS.filter((x) => grantsOf(p, rows).has(x))
      : OVERSIGHT_GRANTS.filter((x) => rows.grants.some((r) => !r.ended_at && idOf(r.holder_member) === p.memberId && r.grant === x));
    if (!g.length) continue;
    holders.push({ kind: "person", id: p.memberId, name: nameOf.get(p.memberId) ?? "Member", title: titleOf(p), grants: g, set: setKeyOf(g), fromDefaults: usingDefaults });
  }
  const heldDirect = new Set(holders.map((h) => h.id));
  for (const gr of groups) {
    const held = OVERSIGHT_GRANTS.filter((x) => ctx.rows.grants.some((r) => !r.ended_at && idOf(r.holder_group) === String(gr.id) && r.grant === x));
    holders.push({
      kind: "group",
      id: String(gr.id),
      name: String(gr.name),
      title: "Group",
      grants: held,
      set: setKeyOf(held),
      members: groupMembers.filter((m) => idOf(m.group) === String(gr.id)).map((m) => ({ id: String(idOf(m.member)), name: nameOf.get(String(idOf(m.member))) ?? "Member" })),
      fromDefaults: false,
    });
  }
  // A person who belongs to a group has the group's grants too; they show under the group, not as a second row of their own.
  const candidates = ctx.people.filter((p) => !heldDirect.has(p.memberId)).map((p) => ({ id: p.memberId, name: nameOf.get(p.memberId) ?? "Member", title: titleOf(p) }));
  const grantRows = usingDefaults ? [] : await readAll(client, "oversight_grants", { fields: ["grant", "holder_member", "holder_group", "given_by", "given_at", "ended_by", "ended_at", "note"], filter: org, sort: ["-given_at"] });
  const userName = new Map(members.filter((m) => m.user).map((m) => [String(idOf(m.user)), fullName(m)]));
  const groupName = new Map((await readAll(client, "oversight_groups", { fields: ["id", "name"], filter: org })).map((g) => [String(g.id), String(g.name)]));
  const history = grantHistory(
    grantRows.map((r) => ({ grant: String(r.grant), holder_member: idOf(r.holder_member), holder_group: idOf(r.holder_group), given_by: idOf(r.given_by), given_at: r.given_at ?? null, ended_by: idOf(r.ended_by), ended_at: r.ended_at ?? null, note: r.note ?? null })),
    { member: (id) => nameOf.get(id) ?? "A member", group: (id) => groupName.get(id) ?? "A group", user: (id) => userName.get(id) ?? "a board member" },
  );
  return { holders, candidates, usingDefaults, history };
}

async function writeDefaultsOut(client: LedgerClient, ctx: CloseContext, userId: string): Promise<void> {
  if (ctx.rows.grants.length) return;
  for (const r of materializeDefaults(ctx.people)) {
    await client.request(createItem("oversight_grants", { organization: ctx.orgId, holder_member: r.memberId, grant: r.grant, preset: r.preset, given_by: userId, given_at: new Date().toISOString(), note: "Default, written when the board first changed who can see the books." }));
  }
}

/** Give a person or a group exactly these grants (anything not listed is ended). */
export async function setGrants(client: LedgerClient, ctx: CloseContext, userId: string, holder: { member?: string; group?: string }, wanted: readonly string[], preset?: string | null): Promise<void> {
  const key = holder.member ? "holder_member" : "holder_group";
  const id = holder.member ?? holder.group;
  if (!id) throw new CloseRefusal("Pick a person or a group.", 400);
  const known = holder.member ? ctx.people.some((p) => p.memberId === id) : (await readAll(client, "oversight_groups", { fields: ["id"], filter: { id: { _eq: id }, organization: { _eq: ctx.orgId }, ended_at: { _null: true } } })).length > 0;
  if (!known) throw new CloseRefusal("That person or group is not part of this community.", 404);
  await writeDefaultsOut(client, ctx, userId);
  const current = await readAll(client, "oversight_grants", { fields: ["id", "grant", "ended_at"], filter: { organization: { _eq: ctx.orgId }, [key]: { _eq: id }, ended_at: { _null: true } } });
  const change = diffHolder(current.map((r) => String(r.grant)), withBooksView(wanted));
  const now = new Date().toISOString();
  for (const r of current.filter((x) => change.end.includes(x.grant))) await client.request(updateItem("oversight_grants", r.id, { ended_by: userId, ended_at: now }));
  for (const g of change.add) await client.request(createItem("oversight_grants", { organization: ctx.orgId, [key]: id, grant: g, preset: preset ?? null, given_by: userId, given_at: now }));
}

export async function createGroup(client: LedgerClient, ctx: CloseContext, userId: string, name: string, memberIds: readonly string[]): Promise<string> {
  const clean = name.trim().slice(0, 120);
  if (!clean) throw new CloseRefusal("Give the group a name.", 400);
  const g = (await client.request(createItem("oversight_groups", { organization: ctx.orgId, name: clean, created_by: userId, created_at: new Date().toISOString() }))) as any;
  await setGroupMembers(client, ctx, userId, String(g.id), memberIds);
  return String(g.id);
}

/** A group id from the client must belong to this community and still be running (R.1: no cross-community write). */
async function requireOwnGroup(client: LedgerClient, ctx: CloseContext, group: string): Promise<void> {
  const rows = await readAll(client, "oversight_groups", { fields: ["id"], filter: { id: { _eq: group }, organization: { _eq: ctx.orgId }, ended_at: { _null: true } } });
  if (!rows.length) throw new CloseRefusal("That group is not part of this community.", 404);
}

export async function setGroupMembers(client: LedgerClient, ctx: CloseContext, userId: string, group: string, memberIds: readonly string[]): Promise<void> {
  await requireOwnGroup(client, ctx, group);
  const valid = new Set(ctx.people.map((p) => p.memberId));
  const wanted = new Set(memberIds.filter((m) => valid.has(m)));
  const current = await readAll(client, "oversight_group_members", { fields: ["id", "member"], filter: { organization: { _eq: ctx.orgId }, group: { _eq: group }, ended_at: { _null: true } } });
  const now = new Date().toISOString();
  for (const r of current) if (!wanted.has(String(idOf(r.member)))) await client.request(updateItem("oversight_group_members", r.id, { ended_at: now }));
  const have = new Set(current.map((r) => String(idOf(r.member))));
  for (const m of wanted) if (!have.has(m)) await client.request(createItem("oversight_group_members", { organization: ctx.orgId, group, member: m, added_by: userId, added_at: now }));
}

export async function endGroup(client: LedgerClient, ctx: CloseContext, userId: string, group: string): Promise<void> {
  await requireOwnGroup(client, ctx, group);
  const now = new Date().toISOString();
  const grants = await readAll(client, "oversight_grants", { fields: ["id"], filter: { organization: { _eq: ctx.orgId }, holder_group: { _eq: group }, ended_at: { _null: true } } });
  for (const r of grants) await client.request(updateItem("oversight_grants", r.id, { ended_by: userId, ended_at: now }));
  await client.request(updateItem("oversight_groups", group, { ended_at: now }));
}
