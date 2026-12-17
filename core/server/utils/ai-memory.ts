/**
 * What the assistant remembers, stored (docs/plan-ai-companion.md §3.2, §3.6).
 * The rules are core/shared/ai/memory.ts (pure); this file is Directus.
 *
 * `ai_memories` is server-token only: every read here is filtered to the
 * community, and every change is checked against canForget / canRescope first.
 * Off means off: when the community's `ai_memory_enabled` or the person's
 * profile `memory_enabled` is false, nothing is read and nothing is written. A
 * missing profile row or a missing org value is on.
 *
 * Forgetting keeps the row (status forgotten, forgotten_by); a correction keeps
 * the old row too (status superseded, superseded_by).
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { OFFICER_ACTORS } from "#core/shared/ai/access";
import { searchViewerFrom } from "#core/shared/search/viewer";
import {
  ABOUT_TYPES,
  MEMORY_KINDS,
  REFUSAL_MONEY,
  REFUSAL_RESIDENT,
  REFUSAL_SECRET,
  aboutResident,
  canForget,
  canRescope,
  cleanFact,
  looksLikeSecret,
  memoryTag,
  parseMemoryTag,
  scopeOf,
  visibleTo,
  type AboutType,
  type MemoryActor,
  type MemoryKind,
  type MemoryRow,
  type MemoryScope,
} from "#core/shared/ai/memory";

const C = "ai_memories";
/** Rows a turn reads: the board's and the person's own, newest first. */
export const MEMORY_READ_LIMIT = 300;

const FIELDS = [
  "id", "organization", "user", "kind", "fact", "about_type", "about_id", "about_label", "money", "taught_by.id",
  "taught_by.first_name", "taught_by.last_name", "written_by", "learned_via", "status", "superseded_by", "forgotten_by",
  "date_created", "date_updated", "reviewed_at",
];

const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? (v.id != null ? String(v.id) : null) : String(v));

/** A row as the pure rules read it: relations flattened to ids, the teacher's name resolved. */
export function normalizeMemory(raw: any): MemoryRow {
  const t = raw?.taught_by && typeof raw.taught_by === "object" ? raw.taught_by : null;
  const name = t ? [t.first_name, t.last_name].filter(Boolean).join(" ").trim() : "";
  return {
    id: String(raw.id),
    organization: idOf(raw.organization) ?? undefined,
    user: idOf(raw.user),
    kind: (MEMORY_KINDS as readonly string[]).includes(raw.kind) ? raw.kind : "fact",
    fact: String(raw.fact ?? ""),
    about_type: raw.about_type ?? null,
    about_id: raw.about_id == null ? null : String(raw.about_id),
    about_label: raw.about_label ?? null,
    money: !!raw.money,
    taught_by: idOf(raw.taught_by),
    taught_by_name: name || null,
    written_by: raw.written_by ?? null,
    learned_via: raw.learned_via ?? null,
    status: raw.status ?? "active",
    superseded_by: idOf(raw.superseded_by),
    forgotten_by: idOf(raw.forgotten_by),
    date_created: raw.date_created ?? null,
    date_updated: raw.date_updated ?? null,
    reviewed_at: raw.reviewed_at ?? null,
  } as MemoryRow;
}

// ─── Who is asking ───────────────────────────────────────────────────────────

export interface MemoryCaller {
  orgId: string;
  userId: string;
  actors: readonly string[];
}

/** Admin or officer, from the actor hats the role gate already resolved. */
export const actorOf = (c: MemoryCaller): MemoryActor => ({
  userId: String(c.userId),
  admin: c.actors.includes("admin"),
  officer: c.actors.some((a) => (OFFICER_ACTORS as readonly string[]).includes(a)),
});

/** Whether this caller sees money: the app's own check (SearchViewer.money). */
export const seesMoney = (c: MemoryCaller): boolean => searchViewerFrom({ userId: c.userId, actors: c.actors as any }).money;

// ─── The two switches ────────────────────────────────────────────────────────

/** The org's `ai_memory_enabled`, from a read already in hand. Missing is on. */
export const orgMemoryOn = (orgRow: { ai_memory_enabled?: unknown } | null | undefined): boolean => orgRow?.ai_memory_enabled !== false;
/** The person's `memory_enabled`, from the profile row. Missing row is on. */
export const personMemoryOn = (profile: { memory_enabled?: unknown } | null | undefined): boolean => profile?.memory_enabled !== false;

export interface MemorySwitches {
  community: boolean;
  person: boolean;
  /** Both on. */
  on: boolean;
}

export const switchesFrom = (orgRow: any, profile: any): MemorySwitches => {
  const community = orgMemoryOn(orgRow);
  const person = personMemoryOn(profile);
  return { community, person, on: community && person };
};

/** The two switches, two reads. For the routes; a turn gets them from its own batch. */
export async function readSwitches(orgId: string, userId: string): Promise<MemorySwitches> {
  const directus = getTypedDirectus();
  const [org, profile] = await Promise.all([
    directus.request(readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["id", "ai_memory_enabled"], limit: 1 } as any)),
    directus.request(readItems("ai_person_profiles" as any, { filter: { user: { _eq: userId }, organization: { _eq: orgId } }, fields: ["id", "memory_enabled"], limit: 1 } as any)),
  ]);
  return switchesFrom((org as any[])?.[0], (profile as any[])?.[0]);
}

/** A person's own switch, on their profile (the row is made if they have none). */
export async function setPersonSwitch(userId: string, orgId: string, enabled: boolean): Promise<void> {
  const directus = getTypedDirectus();
  const rows = (await directus.request(
    readItems("ai_person_profiles" as any, { filter: { user: { _eq: userId }, organization: { _eq: orgId } }, fields: ["id"], limit: 1 } as any),
  )) as any[];
  if (rows?.[0]) await directus.request(updateItem("ai_person_profiles" as any, rows[0].id, { memory_enabled: enabled } as any));
  else await directus.request(createItem("ai_person_profiles" as any, { user: userId, organization: orgId, memory_enabled: enabled } as any));
}

/** The community's switch. */
export async function setCommunitySwitch(orgId: string, enabled: boolean): Promise<void> {
  await getTypedDirectus().request(updateItem("hoa_organizations" as any, orgId, { ai_memory_enabled: enabled } as any));
}

/** The community's background learning: the switch and the daily ceiling in credits (empty: 40 per active staff member). */
export interface BackgroundSettings {
  enabled: boolean;
  cap: number | null;
}

export const backgroundFrom = (org: { ai_background_enabled?: unknown; ai_background_daily_cap?: unknown } | null | undefined): BackgroundSettings => {
  const raw = org?.ai_background_daily_cap;
  const n = raw == null || raw === "" ? null : Number(raw);
  return { enabled: org?.ai_background_enabled !== false, cap: n != null && Number.isFinite(n) ? n : null };
};

/** The most credits a day the ceiling can be set to. */
export const BACKGROUND_CAP_MAX = 100000;

/** A cap from the admin's field: empty is the default, else a whole number from 0 to 100,000. Null when it isn't one. */
export function parseBackgroundCap(v: unknown): { ok: true; cap: number | null } | { ok: false } {
  if (v == null || (typeof v === "string" && !v.trim())) return { ok: true, cap: null };
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= BACKGROUND_CAP_MAX ? { ok: true, cap: n } : { ok: false };
}

export async function readBackground(orgId: string): Promise<BackgroundSettings> {
  const [org] = (await getTypedDirectus().request(
    readItems("hoa_organizations" as any, { filter: { id: { _eq: orgId } }, fields: ["id", "ai_background_enabled", "ai_background_daily_cap"], limit: 1 } as any),
  )) as any[];
  return backgroundFrom(org);
}

export async function setBackground(orgId: string, patch: { enabled?: boolean; cap?: number | null }): Promise<void> {
  const data: Record<string, unknown> = {};
  if (patch.enabled !== undefined) data.ai_background_enabled = patch.enabled;
  if (patch.cap !== undefined) data.ai_background_daily_cap = patch.cap;
  await getTypedDirectus().request(updateItem("hoa_organizations" as any, orgId, data as any));
}

// ─── Read ────────────────────────────────────────────────────────────────────

/** The read a turn folds into its guided-search request: the board's active memories and the person's own. */
export function memoryReadSpec(orgId: string, userId: string) {
  return {
    collection: C,
    filter: {
      organization: { _eq: orgId },
      status: { _eq: "active" },
      _or: [{ user: { _null: true } }, { user: { _eq: userId } }],
    },
    fields: FIELDS,
    sort: ["-date_created"],
    limit: MEMORY_READ_LIMIT,
  };
}

/** The rows that read brought back, as the rules read them. Empty when memory is off. */
export function memoriesFromRows(rows: unknown, on: boolean): MemoryRow[] {
  if (!on || !Array.isArray(rows)) return [];
  return rows.map(normalizeMemory);
}

/** The memories this caller may read, grouped by scope. Empty when memory is off. */
export async function listMemories(c: MemoryCaller): Promise<{ switches: MemorySwitches; board: MemoryRow[]; mine: MemoryRow[] }> {
  const switches = await readSwitches(c.orgId, c.userId);
  // The switches govern conversations, not the review page: the lists show either way.
  const rows = (await getTypedDirectus().request(readItems(C as any, memoryReadSpec(c.orgId, c.userId) as any))) as any[];
  const viewer = { userId: String(c.userId), money: seesMoney(c) };
  const all = memoriesFromRows(rows, true).filter((m) => visibleTo(m, viewer));
  return { switches, board: all.filter((m) => !m.user), mine: all.filter((m) => !!m.user) };
}

async function readOne(orgId: string, id: string): Promise<MemoryRow | null> {
  const rows = (await getTypedDirectus().request(
    readItems(C as any, { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: FIELDS, limit: 1 } as any),
  )) as any[];
  return rows?.[0] ? normalizeMemory(rows[0]) : null;
}

// ─── Write ───────────────────────────────────────────────────────────────────

export interface RememberInput {
  fact?: unknown;
  kind?: unknown;
  scope?: unknown;
  money?: unknown;
  about_type?: unknown;
  about_id?: unknown;
  about_label?: unknown;
  replaces?: unknown;
}

export interface MemoryContext extends MemoryCaller {
  /** The turn's switches: memory is written only when both are on. */
  on: boolean;
  /** The memories this turn already read, so a repeat is not saved twice and a forget needs no read. */
  known?: MemoryRow[];
  conversationId?: string | null;
  messageId?: string | null;
  /** Who wrote the words: the assistant, in a chat turn. */
  writtenBy?: "person" | "assistant";
}

/** What the tool hands back to the model, and what the client's receipt is built from. */
export interface MemoryResult {
  success: boolean;
  /** Plain words the model can relay. */
  error?: string;
  receipt?: MemoryReceipt;
}

export interface MemoryReceipt {
  op: "remembered" | "forgotten";
  id: string;
  scope: MemoryScope;
  text: string;
  kind?: MemoryKind;
  aboutLabel?: string | null;
  /** The memory a correction replaced. */
  replacedId?: string | null;
  /** The same words were already remembered: nothing new was saved, so there is nothing to undo. */
  existing?: boolean;
}

const off = (): MemoryResult => ({ success: false, error: "Memory is turned off here, so nothing was saved." });

/** Save one memory, after the refusals. Never throws for a refusal: the model relays `error`. */
export async function rememberMemory(ctx: MemoryContext, input: RememberInput): Promise<MemoryResult> {
  if (!ctx.on) return off();
  const fact = cleanFact(input.fact);
  if (!fact) return { success: false, error: "There was nothing to remember." };

  // The two refusals first, in the order a person would expect to hear them.
  if (aboutResident({ about_type: input.about_type, about_label: input.about_label, fact })) return { success: false, error: REFUSAL_RESIDENT };
  if (looksLikeSecret(fact)) return { success: false, error: REFUSAL_SECRET };

  const aboutType = (ABOUT_TYPES as readonly string[]).includes(String(input.about_type)) ? (String(input.about_type) as AboutType) : null;
  const kind: MemoryKind = (["fact", "preference", "instruction", "decision"] as const).includes(input.kind as any) ? (input.kind as MemoryKind) : "fact";
  const scope: MemoryScope = input.scope === "me" ? "me" : "board";
  const money = input.money === true;
  // Only a role that reads money may save a money memory: it could never be read back.
  if (money && !seesMoney(ctx)) return { success: false, error: REFUSAL_MONEY };

  const userId = String(ctx.userId);
  const sameWords = (m: MemoryRow) => m.status === "active" && m.fact.toLowerCase() === fact.toLowerCase() && scopeOf(m) === scope && (scope === "board" || m.user === userId);
  const twin = ctx.known?.find(sameWords);
  if (twin) return { success: true, receipt: { op: "remembered", id: twin.id, scope, text: twin.fact, kind: twin.kind, aboutLabel: twin.about_label ?? null, existing: true } };

  const directus = getTypedDirectus();
  const created = (await directus.request(
    createItem(C as any, {
      organization: ctx.orgId,
      user: scope === "me" ? userId : null,
      kind,
      fact,
      about_type: aboutType,
      about_id: aboutType && input.about_id != null && String(input.about_id).trim() ? String(input.about_id).trim() : null,
      about_label: aboutType && input.about_label ? String(input.about_label).trim().slice(0, 200) : null,
      money,
      taught_by: userId,
      written_by: ctx.writtenBy ?? "assistant",
      learned_via: "chat",
      source_conversation: ctx.conversationId ?? null,
      source_message: ctx.messageId ?? null,
      status: "active",
    } as any),
  )) as any;
  const id = String(created.id);

  // A correction: the old one stops holding, if this person may forget it.
  let replacedId: string | null = null;
  const oldId = parseMemoryTag(input.replaces);
  if (oldId && oldId !== id) {
    const old = ctx.known?.find((m) => m.id === oldId) ?? (await readOne(ctx.orgId, oldId).catch(() => null));
    const viewer = { userId, money: seesMoney(ctx) };
    if (old && old.status === "active" && visibleTo(old, viewer) && canForget(old, actorOf(ctx))) {
      await directus.request(updateItem(C as any, oldId, { status: "superseded", superseded_by: id } as any));
      replacedId = oldId;
    }
  }

  return { success: true, receipt: { op: "remembered", id, scope, text: fact, kind, aboutLabel: aboutType ? (input.about_label ? String(input.about_label) : null) : null, replacedId } };
}

/** Forget one memory: the row stays with status forgotten and who forgot it. */
export async function forgetMemory(ctx: MemoryContext, rawId: unknown): Promise<MemoryResult & { status?: 404 | 403 | 409 }> {
  if (!ctx.on) return { ...off(), status: 409 };
  const id = parseMemoryTag(rawId);
  if (!id) return { success: false, error: "That is not a memory id.", status: 404 };
  const row = ctx.known?.find((m) => m.id === id) ?? (await readOne(ctx.orgId, id));
  const viewer = { userId: String(ctx.userId), money: seesMoney(ctx) };
  // One they can't read is one that doesn't exist, for them.
  if (!row || row.status !== "active" || !visibleTo(row, viewer)) return { success: false, error: "I don't have a memory with that id.", status: 404 };
  if (!canForget(row, actorOf(ctx))) {
    return { success: false, error: "Only an admin or a board officer can forget one of the board's memories, or the person who taught it within a day.", status: 403 };
  }
  const directus = getTypedDirectus();
  await directus.request(updateItem(C as any, id, { status: "forgotten", forgotten_by: String(ctx.userId) } as any));
  // A correction that is taken back brings the memory it replaced back with it.
  const replaced = (await directus
    .request(readItems(C as any, { filter: { superseded_by: { _eq: id }, organization: { _eq: ctx.orgId }, status: { _eq: "superseded" } }, fields: ["id"], limit: 5 } as any))
    .catch(() => [])) as any[];
  for (const r of replaced ?? []) await directus.request(updateItem(C as any, r.id, { status: "active", superseded_by: null } as any));
  return { success: true, receipt: { op: "forgotten", id, scope: scopeOf(row), text: row.fact, kind: row.kind, aboutLabel: row.about_label ?? null } };
}

/** Keep This to Me / Share With the Board. */
export async function rescopeMemory(ctx: MemoryContext, rawId: unknown, to: MemoryScope): Promise<MemoryResult & { status?: 404 | 403 | 409; memory?: MemoryRow }> {
  if (!ctx.on) return { ...off(), status: 409 };
  const id = parseMemoryTag(rawId);
  const row = id ? await readOne(ctx.orgId, id) : null;
  const viewer = { userId: String(ctx.userId), money: seesMoney(ctx) };
  if (!row || row.status !== "active" || !visibleTo(row, viewer)) return { success: false, error: "I don't have a memory with that id.", status: 404 };
  if (scopeOf(row) === to) return { success: true, memory: row, receipt: { op: "remembered", id: row.id, scope: to, text: row.fact, kind: row.kind, aboutLabel: row.about_label ?? null } };
  if (!canRescope(row, to, actorOf(ctx))) {
    return {
      success: false,
      status: 403,
      error: to === "me" ? "Only an admin or a board officer can keep one of the board's memories to themselves, or the person who taught it within a day." : "Only the person it belongs to can share it with the board.",
    };
  }
  await getTypedDirectus().request(updateItem(C as any, row.id, { user: to === "me" ? String(ctx.userId) : null } as any));
  const next = { ...row, user: to === "me" ? String(ctx.userId) : null };
  return { success: true, memory: next, receipt: { op: "remembered", id: row.id, scope: to, text: row.fact, kind: row.kind, aboutLabel: row.about_label ?? null } };
}

/** The tool result the model reads back for one call. */
export function toolResultFor(res: MemoryResult): { content: string; is_error: boolean } {
  if (!res.success) return { content: JSON.stringify({ success: false, error: res.error }), is_error: true };
  const r = res.receipt!;
  return {
    content: JSON.stringify({
      success: true,
      summary:
        r.op === "forgotten"
          ? `Forgot ${memoryTag(r.id)}.`
          : `${r.scope === "me" ? "Remembered for the person" : "Remembered for the board"} as ${memoryTag(r.id)}. The person sees a receipt with Undo.`,
    }),
    is_error: false,
  };
}

/** One row as the review page shows it, with what this caller may do to it. */
export function memoryView(m: MemoryRow, c: MemoryCaller) {
  const actor = actorOf(c);
  return {
    id: m.id,
    scope: scopeOf(m),
    kind: m.kind,
    text: m.fact,
    aboutType: m.about_type ?? null,
    aboutLabel: m.about_label ?? null,
    money: !!m.money,
    taughtBy: m.taught_by_name ?? null,
    learnedVia: m.learned_via ?? null,
    reviewedAt: m.reviewed_at ?? null,
    date: m.date_created ?? null,
    canForget: canForget(m, actor),
    canKeep: canRescope(m, "me", actor),
    canShare: canRescope(m, "board", actor),
  };
}

/** The caller from a request, after the role gate has answered with `actors`. */
export function callerFrom(session: any, orgId: string, actors: readonly string[]): MemoryCaller {
  const userId = session?.user?.id;
  if (!userId) throw createError({ statusCode: 401, message: "Sign in first" });
  return { orgId, userId: String(userId), actors };
}
