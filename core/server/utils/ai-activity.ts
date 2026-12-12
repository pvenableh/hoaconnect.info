/**
 * The writes behind the operator's history (docs/plan-ai-access.md §4 P8): one
 * `ai_activity` row per turn, one `ai_settings_changes` row per change to a
 * community's assistant settings, and the sweep that drops old text.
 *
 * All three collections are admin token only, and nothing here writes a ledger
 * entry, a notification or anything else a community can see.
 *
 * Both recorders are best-effort: they never throw and never hold a turn or a
 * save for more than WRITE_BUDGET_MS. They are awaited, not detached, because
 * Vercel freezes a function once its response is sent (audit:detached-promises);
 * a streamed turn records after the answer has reached the person.
 */
import type { H3Event } from "h3";
import { createItem, readItem, readItems, updateItems } from "@directus/sdk";
import { AI_TEXT_KEPT_DAYS, maskDeep, storedText, type AiActivitySurface } from "#core/shared/ai/activity";
import { subjectFor } from "#core/shared/ai/subject";
import { featureOrgFor } from "./features";

const WRITE_BUDGET_MS = 2000;
const SWEEP_BATCH = 500;

export interface AiActivityInput {
  orgId: string;
  /** The person who asked. Set explicitly: the app token's own stamp is not the author. */
  userId: string | null;
  surface: AiActivitySurface;
  question: string;
  answer?: string | null;
  citations?: readonly unknown[] | null;
  route?: string | null;
  why?: string | null;
  entityType?: string | null;
  conversationId?: string | null;
  transactionId?: string | null;
  credits?: number;
  usage?: { input_tokens?: number | null; output_tokens?: number | null } | null;
  model?: string | null;
}

/** Runs `work` and swallows its failure; gives up waiting after the budget. */
async function bestEffort(label: string, work: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[${label}] still writing after ${WRITE_BUDGET_MS}ms; not waiting`);
      resolve();
    }, WRITE_BUDGET_MS);
  });
  const run = (async () => {
    try {
      await work();
    } catch (e: any) {
      console.warn(`[${label}] not recorded:`, e?.errors?.[0]?.message ?? e?.message ?? e);
    }
  })();
  await Promise.race([run, budget]);
  clearTimeout(timer);
}

/**
 * False when the community turned "Help improve the assistant" off, and when
 * that cannot be read: an unknown answer keeps no text.
 */
async function keepsText(event: H3Event, orgId: string): Promise<boolean> {
  try {
    let value = (await featureOrgFor(event, orgId)).ai_improve_opt_in;
    if (value === undefined) {
      const row: any = await getTypedDirectus().request(
        readItem("hoa_organizations" as any, orgId, { fields: ["ai_improve_opt_in"] } as any),
      );
      value = row?.ai_improve_opt_in;
      if (value === undefined) return false;
    }
    return value !== false;
  } catch {
    return false;
  }
}

/** One row for one turn. Call it once, after the turn has been charged. */
export async function recordAiActivity(event: H3Event, input: AiActivityInput): Promise<void> {
  await bestEffort("ai-activity", async () => {
    const keep = await keepsText(event, input.orgId);
    await getTypedDirectus().request(
      createItem("ai_activity" as any, {
        organization: input.orgId,
        user: input.userId,
        surface: input.surface,
        route: input.route ?? null,
        why: input.why ?? null,
        // A category, not the words: it is kept when the text is not.
        subject: subjectFor(input.question, input.entityType),
        question: keep ? storedText(input.question) : null,
        answer: keep ? storedText(input.answer) : null,
        citations: keep && input.citations?.length ? maskDeep(input.citations) : null,
        entity_type: input.entityType || null,
        conversation: input.conversationId ?? null,
        transaction: input.transactionId ?? null,
        credits: input.credits ?? 0,
        input_tokens: input.usage?.input_tokens ?? 0,
        output_tokens: input.usage?.output_tokens ?? 0,
        model: input.model ?? null,
      } as any),
    );
  });
}

export type AiSettingsKind = "feature" | "audiences" | "member_cap" | "improve_opt_in" | "policy" | "member_override";

export interface AiSettingsChange {
  orgId: string;
  actorId: string | null;
  kind: AiSettingsKind;
  subjectMemberId?: string | null;
  before: unknown;
  after: unknown;
}

/** Key order is not a change: Directus hands JSON back in its own. */
const canonical = (v: unknown): string =>
  JSON.stringify(v ?? null, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x,
  );

/** One trail row for one save; nothing when nothing changed. */
export async function recordAiSettingsChange(change: AiSettingsChange): Promise<void> {
  if (canonical(change.before) === canonical(change.after)) return;
  await bestEffort("ai-settings-change", () =>
    getTypedDirectus().request(
      createItem("ai_settings_changes" as any, {
        organization: change.orgId,
        actor: change.actorId,
        kind: change.kind,
        subject_member: change.subjectMemberId ?? null,
        before: change.before ?? null,
        after: change.after ?? null,
      } as any),
    ),
  );
}

/** Drops question, answer and citations from turns older than a year. The numbers stay. */
export async function clearOldAiText(now: Date = new Date(), opts: { dryRun?: boolean } = {}): Promise<{ cleared: number; before: string }> {
  const before = new Date(now.getTime() - AI_TEXT_KEPT_DAYS * 86_400_000).toISOString();
  const directus = getTypedDirectus();
  const filter = {
    _and: [
      { date_created: { _lte: before } },
      { _or: [{ question: { _nnull: true } }, { answer: { _nnull: true } }, { citations: { _nnull: true } }] },
    ],
  };
  let cleared = 0;
  for (;;) {
    const rows = (await directus.request(
      readItems("ai_activity" as any, {
        filter,
        fields: ["id"],
        limit: SWEEP_BATCH,
        // A dry run clears nothing, so it pages past what it has counted.
        ...(opts.dryRun ? { offset: cleared } : {}),
      } as any),
    )) as Array<{ id: string }>;
    if (!rows?.length) break;
    if (!opts.dryRun) {
      await directus.request(
        updateItems("ai_activity" as any, rows.map((r) => r.id), { question: null, answer: null, citations: null } as any),
      );
    }
    cleared += rows.length;
    if (rows.length < SWEEP_BATCH) break;
  }
  return { cleared, before };
}
