/**
 * How the assistant learns with nobody watching (docs/plan-ai-companion.md §3.9).
 *
 *   - Quiet conversation: no new message for 45 minutes and not yet recapped. It
 *     gets a two-line recap (kind `recap`) and up to 3 proposed facts.
 *   - Nightly: the same, as a catch-up across the community's last day: any
 *     conversation the quiet pass has not finished (it was never swept, or its
 *     batches failed). It is also the only pass that tries a conversation again
 *     after two failures.
 *
 * Both send ONE Message Batch per community per run (fast model, half price)
 * and write nothing yet: each request is a `queued` ai_activity row (the
 * reservation against the day's ceiling, see ai-background-guard.ts). The
 * collect step reads ended batches and writes what came back.
 *
 * What is written, and what is not:
 *   - Every fact goes through the chat tools' rules (`screenLearned`: never
 *     about a member, a household or a unit; never a password, code, card or
 *     account number), is never a money fact (a pass nobody watches can't check the
 *     owner may read it back, so it is dropped), `written_by` assistant,
 *     `learned_via` recap or nightly, and `reviewed_at` empty, so it shows on
 *     the review page as "Learned overnight" until someone has seen it.
 *   - Every memory is the conversation owner's own (scope "me"). A private chat
 *     does not become the board's memory behind the person's back; the review
 *     page's scope switch shares it.
 *   - A person whose own memory switch is off is not read at all: no model
 *     call, no recap, no fact. The community's AI, memory and background
 *     switches are checked before a request is made, and again before its
 *     answer is written.
 *   - A request that failed (errored, expired, canceled, batch never ended)
 *     writes nothing. It is marked `failed`, and the quiet pass may try the
 *     conversation again (twice at most); a billed answer with nothing usable
 *     is marked `done` and dropped.
 *
 * The platform pays; the community's wallet is never touched (the guard says how).
 */
import { createItem, readItems, updateItem } from "@directus/sdk";
import { creditsForUsage } from "#core/shared/ai/credits";
import {
  BATCH_GIVE_UP_MS,
  BACKGROUND_ORG_FIELDS,
  MAX_FAILED_TRIES,
  MAX_PER_ORG_PER_RUN,
  QUIET_AFTER_MS,
  QUIET_WITHIN_MS,
  residentContext,
  batchCustomId,
  buildRecapPrompt,
  estimateInputTokens,
  RECAP_MAX_OUTPUT_TOKENS,
  screenLearned,
  switchOff,
  type LearnVia,
} from "#core/shared/ai/background";
import { ABOUT_TYPES, aboutResident } from "#core/shared/ai/memory";
import { BACKGROUND_SURFACE, backgroundVerdictFor } from "./ai-background-guard";
import { BATCH_MODEL, type BatchApi, type BatchOutcome } from "./llm/batch";
import { readOrgsWithFeatures } from "./features";

/** A batch is half price; the ceiling counts the platform's cost with no margin. */
const BATCH_AT_COST = { marginMultiplier: 0.5 } as const;
/** The batch id of a row whose batch is not created yet. */
const PENDING_BATCH = "pending";
const MESSAGES_PER_CONVERSATION = 40;
const KNOWN_MEMORIES_READ = 300;
/** Conversations read for messages in one run, so the first read is bounded. */
const MESSAGE_ROWS_READ = 3000;

export interface OrgLearnReport {
  organization: string;
  /** Why nothing was sent for this community, when nothing was. */
  skipped?: "demo" | "ai_off" | "memory_off" | "background_off" | "ceiling" | "none_quiet";
  considered: number;
  queued: number;
  /** Conversations left out: person's switch off, already handled, tried too often, or no room today. */
  left: number;
  batchId?: string;
  reserved?: number;
}

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id != null ? String(v.id) : null));

/** Credits a request is held at before its answer is known: a full-size answer, at the batch's price. */
export function reservationCredits(promptTokens: number): number {
  return Math.max(1, creditsForUsage({ input_tokens: promptTokens, output_tokens: RECAP_MAX_OUTPUT_TOKENS }, BATCH_MODEL, BATCH_AT_COST));
}

/** Credits a collected answer cost the platform. */
export function actualCredits(usage: { input_tokens: number; output_tokens: number } | null): number {
  return usage ? creditsForUsage(usage, BATCH_MODEL, BATCH_AT_COST) : 0;
}

// ─── Sending ─────────────────────────────────────────────────────────────────

/** One community's pass: pick the conversations, check the day's room, send one batch, reserve its cost. */
export async function sendForOrg(
  org: Record<string, any>,
  via: LearnVia,
  deps: { api: BatchApi; now: Date; dryRun?: boolean },
): Promise<OrgLearnReport> {
  const orgId = String(org.id);
  const report: OrgLearnReport = { organization: orgId, considered: 0, queued: 0, left: 0 };

  const verdict = await backgroundVerdictFor(org, deps.now);
  if (!verdict.allowed) return { ...report, skipped: verdict.why };

  const directus = getTypedDirectus();
  const nowMs = deps.now.getTime();
  const since = new Date(nowMs - QUIET_WITHIN_MS).toISOString();

  // The last message of every conversation that spoke in the last day.
  const messageRows = (await directus.request(
    readItems("ai_messages" as any, {
      filter: { organization: { _eq: orgId }, date_created: { _gte: since } },
      fields: ["conversation", "date_created"],
      sort: ["-date_created"],
      limit: MESSAGE_ROWS_READ,
    } as any),
  )) as any[];
  const lastAt = new Map<string, number>();
  for (const m of messageRows ?? []) {
    const c = idOf(m.conversation);
    const t = Date.parse(m.date_created);
    if (c && Number.isFinite(t) && !lastAt.has(c)) lastAt.set(c, t);
  }
  const quiet = [...lastAt.entries()].filter(([, t]) => nowMs - t >= QUIET_AFTER_MS);
  report.considered = quiet.length;
  if (!quiet.length) return { ...report, skipped: "none_quiet" };
  const ids = quiet.map(([c]) => c);

  const [conversations, ledger] = await Promise.all([
    directus.request(
      readItems("ai_conversations" as any, { filter: { id: { _in: ids }, organization: { _eq: orgId } }, fields: ["id", "user", "context"], limit: -1 } as any),
    ) as Promise<any[]>,
    directus.request(
      readItems("ai_activity" as any, {
        filter: { surface: { _eq: BACKGROUND_SURFACE }, conversation: { _in: ids } },
        fields: ["conversation", "route", "date_created"],
        limit: -1,
      } as any),
    ) as Promise<any[]>,
  ]);
  const convById = new Map((conversations ?? []).map((c) => [String(c.id), c]));

  // Handled since its last message (waiting or collected), or failed too often for the quiet pass.
  const handled = new Set<string>();
  const failed = new Map<string, number>();
  for (const r of ledger ?? []) {
    const c = String(r.conversation);
    if (Date.parse(r.date_created) <= (lastAt.get(c) ?? 0)) continue;
    if (r.route === "queued" || r.route === "done") handled.add(c);
    else if (r.route === "failed") failed.set(c, (failed.get(c) ?? 0) + 1);
  }

  const ownerIds = [...new Set((conversations ?? []).map((c) => idOf(c.user)).filter((u): u is string => !!u))];
  const [profiles, memories] = await Promise.all([
    ownerIds.length
      ? (directus.request(
          readItems("ai_person_profiles" as any, { filter: { organization: { _eq: orgId }, user: { _in: ownerIds } }, fields: ["user", "memory_enabled"], limit: -1 } as any),
        ) as Promise<any[]>)
      : Promise.resolve([]),
    directus.request(
      readItems("ai_memories" as any, {
        filter: { organization: { _eq: orgId }, status: { _eq: "active" } },
        fields: ["fact", "user", "money"],
        sort: ["-date_created"],
        limit: KNOWN_MEMORIES_READ,
      } as any),
    ) as Promise<any[]>,
  ]);
  const personOff = new Set((profiles ?? []).filter((p) => p.memory_enabled === false).map((p) => idOf(p.user)!));

  const today = deps.now.toISOString().slice(0, 10);
  const requests: Array<{ customId: string; prompt: string }> = [];
  const rows: Array<{ conversation: string; user: string; credits: number; tokens: number }> = [];
  let left = verdict.left;

  for (const [convId] of quiet) {
    if (requests.length >= MAX_PER_ORG_PER_RUN) { report.left += 1; continue; }
    const conv = convById.get(convId);
    const owner = idOf(conv?.user);
    if (!conv || !owner || residentContext(conv.context) || personOff.has(owner) || handled.has(convId) || (via === "recap" && (failed.get(convId) ?? 0) >= MAX_FAILED_TRIES)) {
      report.left += 1;
      continue;
    }
    const thread = (await directus.request(
      readItems("ai_messages" as any, {
        filter: { conversation: { _eq: convId }, role: { _in: ["user", "assistant"] } },
        fields: ["role", "content"],
        sort: ["-date_created"],
        limit: MESSAGES_PER_CONVERSATION,
      } as any),
    )) as any[];
    if (!thread?.some((m) => m.role === "user")) { report.left += 1; continue; }
    const known = (memories ?? []).filter((m) => !m.money && (!m.user || idOf(m.user) === owner)).map((m) => String(m.fact));
    const prompt = buildRecapPrompt({ today, person: "the staff member", rows: [...thread].reverse(), known });
    const tokens = estimateInputTokens(prompt);
    const credits = reservationCredits(tokens);
    if (credits > left) { report.left += 1; continue; } // no room today; tomorrow's pass finds it again
    left -= credits;
    requests.push({ customId: batchCustomId(convId), prompt });
    rows.push({ conversation: convId, user: owner, credits, tokens });
  }

  if (!requests.length) return report;
  report.reserved = rows.reduce((s, r) => s + r.credits, 0);
  if (deps.dryRun) return { ...report, queued: requests.length };

  // The spend is recorded before the batch exists, so a batch that is sent can never be unrecorded:
  // `queued` rows first (placeholder batch id), then the batch, then its id patched in.
  const made: string[] = [];
  const failAll = async (why: string) => {
    for (const id of made) await markFailed(id, why).catch(() => {});
  };
  try {
    for (const r of rows) {
      const row = (await directus.request(
        createItem("ai_activity" as any, {
          organization: orgId,
          user: r.user,
          surface: BACKGROUND_SURFACE,
          route: "queued",
          why: PENDING_BATCH,
          entity_type: via,
          conversation: r.conversation,
          transaction: null,
          credits: r.credits,
          input_tokens: r.tokens,
          output_tokens: 0,
          model: BATCH_MODEL,
        } as any),
      )) as any;
      made.push(String(row.id));
    }
  } catch (e) {
    await failAll("could not record the reservation");
    throw e;
  }
  let batch: { id: string };
  try {
    batch = await deps.api.create(requests);
  } catch (e) {
    await failAll("batch could not be created");
    throw e;
  }
  report.batchId = batch.id;
  try {
    for (const id of made) {
      await directus.request(updateItem("ai_activity" as any, id, { why: batch.id } as any));
      report.queued += 1;
    }
  } catch (e) {
    await deps.api.cancel(batch.id).catch(() => {});
    await failAll("batch id could not be recorded");
    report.queued = 0;
    throw e;
  }
  return report;
}

/** The sweep both passes run: every community with its switches on and room today. */
export async function sweep(via: LearnVia, deps: { api: BatchApi; now: Date; dryRun?: boolean; orgId?: string | null; deadline?: number }) {
  const orgs = await readOrgsWithFeatures(
    deps.orgId ? { id: { _eq: deps.orgId } } : { status: { _neq: "archived" } },
    ["id", "name", ...BACKGROUND_ORG_FIELDS],
  ).catch(() => [] as any[]);
  const results: OrgLearnReport[] = [];
  for (const org of orgs) {
    // Out of time: the rest wait for the next run (a conversation still quiet is found again).
    if (deps.deadline && Date.now() >= deps.deadline) break;
    try {
      results.push(await sendForOrg(org, via, deps));
    } catch (e: any) {
      console.warn(`[ai-memory-${via}] ${org.id} not sent:`, e?.message ?? e);
      results.push({ organization: String(org.id), considered: 0, queued: 0, left: 0 });
    }
  }
  return {
    organizations: results.length,
    queued: results.reduce((s, r) => s + r.queued, 0),
    results,
  };
}

// ─── Collecting ──────────────────────────────────────────────────────────────

export interface CollectReport {
  waiting: number;
  applied: number;
  failed: number;
  dropped: number;
  memories: number;
  /** Rows left for the next poll when time ran out. */
  left: number;
}

const markFailed = (id: string, why: string) => {
  console.warn(`[ai-batches] request ${id} failed: ${why}`);
  return getTypedDirectus().request(updateItem("ai_activity" as any, id, { route: "failed", credits: 0 } as any));
};

/**
 * Read every batch we are waiting on; write what ended. Safe to run twice: a
 * row is claimed (`done`) before its memories are written, and a batch that
 * ended with a row already closed is skipped.
 */
export async function collect(deps: { api: BatchApi; now: Date; dryRun?: boolean; deadline?: number }): Promise<CollectReport> {
  const report: CollectReport = { waiting: 0, applied: 0, failed: 0, dropped: 0, memories: 0, left: 0 };
  const directus = getTypedDirectus();
  const rows = (await directus.request(
    readItems("ai_activity" as any, {
      filter: { surface: { _eq: BACKGROUND_SURFACE }, route: { _eq: "queued" } },
      fields: ["id", "organization", "user", "why", "conversation", "entity_type", "date_created"],
      sort: ["date_created"],
      limit: 500,
    } as any),
  )) as any[];
  if (!rows?.length) return report;

  const orgIds = [...new Set(rows.map((r) => idOf(r.organization)!))];
  let orgList: any[];
  try {
    orgList = await readOrgsWithFeatures({ id: { _in: orgIds } }, ["id", ...BACKGROUND_ORG_FIELDS]);
  } catch (e: any) {
    // Could not read the switches: nothing is dropped or written; every row stays queued for the next poll.
    console.warn("[ai-batches] communities not read:", e?.message ?? e);
    report.waiting = rows.length;
    return report;
  }
  const orgs = new Map(orgList.map((o) => [String(o.id), o]));

  const byBatch = new Map<string, any[]>();
  for (const r of rows) byBatch.set(String(r.why), [...(byBatch.get(String(r.why)) ?? []), r]);

  const known = new Map<string, Array<{ fact: string; user: string | null }>>();

  for (const [batchId, batchRows] of byBatch) {
    if (deps.deadline && Date.now() >= deps.deadline) { report.left += batchRows.length; continue; }
    const age = deps.now.getTime() - Math.min(...batchRows.map((r) => Date.parse(r.date_created)));
    const giveUp = async (why: string) => {
      if (deps.dryRun) return;
      await deps.api.cancel(batchId).catch(() => {});
      for (const r of batchRows) await markFailed(r.id, why);
      report.failed += batchRows.length;
    };

    let status: string;
    try {
      if (batchId === PENDING_BATCH) throw new Error("its batch is not recorded");
      status = (await deps.api.get(batchId)).status;
    } catch (e: any) {
      if (age >= BATCH_GIVE_UP_MS) await giveUp(`batch unreachable: ${e?.message ?? e}`);
      else report.waiting += batchRows.length;
      continue;
    }
    if (status !== "ended") {
      if (age >= BATCH_GIVE_UP_MS) await giveUp("batch never ended");
      else report.waiting += batchRows.length;
      continue;
    }

    let outcomes: Map<string, BatchOutcome>;
    try {
      outcomes = new Map((await deps.api.results(batchId)).map((o) => [o.customId, o]));
    } catch (e: any) {
      // The results could not be read: nothing is written. Left queued for the next poll; dropped past the give-up age.
      if (age >= BATCH_GIVE_UP_MS) await giveUp(`results unreadable: ${e?.message ?? e}`);
      else report.waiting += batchRows.length;
      continue;
    }

    for (const row of batchRows) {
      const orgId = idOf(row.organization)!;
      const convId = String(row.conversation);
      const outcome = outcomes.get(batchCustomId(convId));
      if (deps.dryRun) continue;

      if (!outcome || (!outcome.object && !outcome.usage)) {
        await markFailed(row.id, outcome?.error ?? "no result for it");
        report.failed += 1;
        continue;
      }
      const credits = actualCredits(outcome.usage);
      const claim = { route: "done", credits, input_tokens: outcome.usage?.input_tokens ?? 0, output_tokens: outcome.usage?.output_tokens ?? 0 };
      const screened = outcome.object ? screenLearned(outcome.object) : null;
      const org = orgs.get(orgId);
      const owner = idOf(row.user);

      try {
        // Billed but nothing to keep: closed so it is not tried again, and counted against the day.
        let dropWhy: string | null = !screened ? (outcome.error ?? "no usable answer") : null;
        if (!dropWhy && (!org || switchOff(org))) dropWhy = "a switch was turned off while it ran";
        if (!dropWhy && owner && (await personIsOff(orgId, owner))) dropWhy = "the person turned memory off while it ran";
        if (!dropWhy && !owner) dropWhy = "no owner";
        if (dropWhy) {
          await directus.request(updateItem("ai_activity" as any, row.id, claim as any));
          report.dropped += 1;
          continue;
        }

        // Write, then close the row: a failure part way leaves it queued, and the next poll
        // writes only what is not there yet (what is already remembered is skipped).
        if (!known.has(orgId)) known.set(orgId, await readKnown(orgId));
        const list = known.get(orgId)!;
        const written = await writeLearned({ orgId, owner: owner!, conversationId: convId, via: row.entity_type === "nightly" ? "nightly" : "recap", screened: screened!, known: list });
        await directus.request(updateItem("ai_activity" as any, row.id, claim as any));
        report.memories += written;
        report.applied += 1;
      } catch (e: any) {
        console.warn(`[ai-batches] request ${row.id} not written, left for the next poll:`, e?.message ?? e);
        known.delete(orgId);
        if (age >= BATCH_GIVE_UP_MS) {
          await markFailed(row.id, "could not be written").catch(() => {});
          report.failed += 1;
        } else report.left += 1;
      }
      if (deps.deadline && Date.now() >= deps.deadline) break;
    }
  }
  return report;
}

async function personIsOff(orgId: string, userId: string): Promise<boolean> {
  const rows = (await getTypedDirectus().request(
    readItems("ai_person_profiles" as any, { filter: { organization: { _eq: orgId }, user: { _eq: userId } }, fields: ["memory_enabled"], limit: 1 } as any),
  )) as any[];
  return rows?.[0]?.memory_enabled === false;
}

async function readKnown(orgId: string): Promise<Array<{ fact: string; user: string | null }>> {
  const rows = (await getTypedDirectus().request(
    readItems("ai_memories" as any, { filter: { organization: { _eq: orgId }, status: { _eq: "active" } }, fields: ["fact", "user"], limit: KNOWN_MEMORIES_READ } as any),
  )) as any[];
  return (rows ?? []).map((m) => ({ fact: String(m.fact), user: idOf(m.user) }));
}

/** Writes the recap and the facts, after the refusals. Returns how many memories were made. */
async function writeLearned(a: {
  orgId: string;
  owner: string;
  conversationId: string;
  via: LearnVia;
  screened: ReturnType<typeof screenLearned>;
  known: Array<{ fact: string; user: string | null }>;
}): Promise<number> {
  const directus = getTypedDirectus();
  const convRows = (await directus.request(
    readItems("ai_conversations" as any, { filter: { id: { _eq: a.conversationId } }, fields: ["context"], limit: 1 } as any),
  )) as any[];
  const ctx = convRows?.[0]?.context ?? {};
  // A conversation about a resident's record is never recapped or learned from.
  if (residentContext(ctx)) return 0;
  const ctxType = (ABOUT_TYPES as readonly string[]).includes(String(ctx?.entityType)) ? String(ctx.entityType) : null;

  const base = {
    organization: a.orgId,
    user: a.owner,
    taught_by: a.owner,
    written_by: "assistant",
    learned_via: a.via,
    source_conversation: a.conversationId,
    status: "active",
    reviewed_at: null,
  };
  const has = (fact: string) => a.known.some((k) => k.fact.toLowerCase() === fact.toLowerCase() && (!k.user || k.user === a.owner));
  let made = 0;

  const recapAboutResident = !!a.screened.recap && aboutResident({ about_label: ctx?.label, fact: a.screened.recap });
  if (a.screened.recap && !recapAboutResident && !has(a.screened.recap)) {
    await directus.request(
      createItem("ai_memories" as any, {
        ...base,
        kind: "recap",
        fact: a.screened.recap,
        about_type: ctxType,
        about_id: ctxType && ctx?.entityId ? String(ctx.entityId) : null,
        about_label: ctxType && ctx?.label ? String(ctx.label).slice(0, 200) : null,
        money: false,
      } as any),
    );
    a.known.push({ fact: a.screened.recap, user: a.owner });
    made += 1;
  }
  for (const f of a.screened.facts) {
    if (has(f.fact)) continue;
    await directus.request(
      createItem("ai_memories" as any, {
        ...base,
        kind: f.kind,
        fact: f.fact,
        about_type: f.about_type,
        about_label: f.about_label,
        money: f.money,
      } as any),
    );
    a.known.push({ fact: f.fact, user: a.owner });
    made += 1;
  }
  return made;
}
