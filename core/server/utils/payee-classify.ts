/**
 * The bank learner's AI tier, its server half (docs/spec-bank-learner.md §8).
 *
 *   - `classifyPayees`: one batched read (the setting and cap, money-out
 *     rows, money-in keys, memory, homes' payment names, the month's
 *     `bank_learner` spend), the candidates (`classifyCandidates`), then at
 *     most `CLASSIFY_MAX_CALLS` calls of `CLASSIFY_MAX_KEYS` keys each, on
 *     the cheapest model. Before every call: the setting, the wallet, then
 *     the monthly cap. After it: the charge (`chargeForCompletion`, feature
 *     `bank_learner`), then `payee_memory.assistant` for each answer and
 *     `ai_checked_at` on every key sent, answered or not.
 *     `ask` refuses an off setting, an empty wallet or a spent cap; `auto`
 *     skips quietly.
 *   - `classifyAfterImport`: the automatic run after a sync or an import
 *     that brought rows. One read of the setting; never throws, never fails
 *     the save that called it.
 *
 * Nothing sent holds an amount, date, account, community, owner, unit or
 * raw description: only payee keys (`classifyPayload`).
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { MODEL_TIERS } from "#core/shared/ai/credits";
import {
  CLASSIFY_MAX_CALLS, CLASSIFY_MAX_KEYS, CLASSIFY_SYSTEM, CLASSIFY_TOOL, CLASSIFY_TOOL_NAME,
  classifyCandidates, classifyFrom, classifyPayload, learnerAiCap, learnerAiSetting, type LearnerAiSetting,
} from "#core/shared/bank/payee-classify";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { MEMORY_COLLECTION, memoryKey } from "./bank-learner";
import { chargeForCompletion, getWalletSummary } from "./ai-wallet";
import { recordAiActivity } from "./ai-activity";
import { getLlmProvider } from "./llm/provider";

/** The cheapest tier: a payee name is a small question. */
export const CLASSIFY_MODEL = MODEL_TIERS.fast;
const CLASSIFY_MAX_TOKENS = 2000;

export type ClassifyMode = "ask" | "auto";

export interface ClassifyOutcome {
  /** Keys sent to the assistant. */
  asked: number;
  /** Keys it answered with a kind. */
  answered: number;
  credits: number;
  /** Keys left for another run. */
  more: number;
  /** Why an automatic run stopped short; an ask refuses instead. */
  stopped?: "off" | "no_credits" | "cap" | null;
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

export function classifySpecs(orgId: string, now: Date): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    org: { collection: "hoa_organizations", fields: ["id", "bank_learner_ai", "bank_learner_ai_cap"], filter: { id: { _eq: orgId } }, limit: 1 },
    rows: {
      collection: "bank_transactions",
      fields: ["amount", "name", "merchant", "payee_key"],
      filter: { ...org, removed_at: { _null: true }, pending: { _eq: false } },
      limit: -1,
    },
    memory: {
      collection: MEMORY_COLLECTION,
      fields: ["id", "payee_key", "direction", "total", "answers", "assistant", "ai_checked_at"],
      filter: { ...org, direction: { _eq: "out" } },
      limit: -1,
    },
    names: { collection: "payment_names", fields: ["key"], filter: { ...org, unit: { _nnull: true } }, limit: -1 },
    spent: {
      collection: "ai_transactions",
      fields: ["credits"],
      filter: { ...org, type: { _eq: "debit" }, feature: { _eq: "bank_learner" }, date_created: { _gte: monthStart(now) } },
      limit: -1,
    },
  };
}

function refuse(statusCode: number, reason: string, statusMessage: string): never {
  throw createError({ statusCode, statusMessage, data: { reason, error: reason } });
}

/**
 * Ask the assistant about payees not seen before. `ask` (a person's click)
 * needs `event`; `auto` runs for no person.
 */
export async function classifyPayees(input: { orgId: string; mode: ClassifyMode; event?: H3Event; userId?: string | null; now?: Date }): Promise<ClassifyOutcome> {
  const { orgId, mode, event, userId = null } = input;
  const now = input.now ?? new Date();
  const read = (await readItemsBatch(classifySpecs(orgId, now) as any)) as Record<string, any[]>;
  const org = read.org?.[0] ?? {};
  const setting: LearnerAiSetting = learnerAiSetting(org.bank_learner_ai);
  const cap = learnerAiCap(org.bank_learner_ai_cap);
  const nothing = (stopped: ClassifyOutcome["stopped"], more = 0): ClassifyOutcome => ({ asked: 0, answered: 0, credits: 0, more, stopped });

  if (setting === "off" || (mode === "auto" && setting !== "auto")) {
    if (mode === "ask") refuse(409, "ai_off", "The assistant does not look at payees in this community. An admin can turn it on in the bank settings.");
    return nothing("off");
  }

  const keys = classifyCandidates({
    rows: read.rows ?? [],
    memory: (read.memory ?? []) as any,
    homeNameKeys: (read.names ?? []).map((n) => String(n.key ?? "")),
  });
  if (!keys.length) return nothing(null);

  const stored = new Map<string, Record<string, any>>((read.memory ?? []).map((m) => [String(m.payee_key), m]));
  let spent = (read.spent ?? []).reduce((s, t) => s + Math.max(0, Number(t.credits) || 0), 0);
  const out: ClassifyOutcome = { asked: 0, answered: 0, credits: 0, more: keys.length, stopped: null };

  for (let call = 0; call < CLASSIFY_MAX_CALLS && out.more > 0; call++) {
    // The wallet, then the cap, before every call.
    if ((await getWalletSummary(orgId)).balanceCredits <= 0) {
      if (mode === "ask" && call === 0) refuse(402, "insufficient_credits", "The community's AI credits are used up. Add credits to ask about payees.");
      out.stopped = "no_credits";
      break;
    }
    if (spent >= cap) {
      if (mode === "ask" && call === 0) refuse(409, "cap_reached", "The assistant has used this month's credits for payees. It starts again next month.");
      out.stopped = "cap";
      break;
    }

    const batch = keys.slice(out.asked, out.asked + CLASSIFY_MAX_KEYS);
    const { payload, ids } = classifyPayload(batch);
    const completion = await getLlmProvider().completeWithTools({
      model: CLASSIFY_MODEL,
      maxTokens: CLASSIFY_MAX_TOKENS,
      system: [{ text: CLASSIFY_SYSTEM, cache: true }],
      messages: [{ role: "user", content: JSON.stringify(payload) }],
      tools: [CLASSIFY_TOOL as any],
      toolChoice: "any",
    });
    const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: CLASSIFY_MODEL, feature: "bank_learner" });
    spent += charge.credits;
    out.credits += charge.credits;
    out.asked += batch.length;
    out.more = keys.length - out.asked;

    const call_ = completion.stopReason === "refusal" ? null : completion.toolCalls.find((c) => c.name === CLASSIFY_TOOL_NAME);
    const answers = call_ ? classifyFrom(call_.input, ids) : [];
    out.answered += answers.length;
    await storeAnswers(orgId, batch, answers, stored, now.toISOString());

    if (event) {
      // The operator's history: counts only, never the payees.
      await recordAiActivity(event, {
        orgId,
        userId,
        surface: "assistant",
        question: `Asked about ${batch.length} ${batch.length === 1 ? "payee" : "payees"}`,
        answer: `${answers.length} answered`,
        model: CLASSIFY_MODEL,
        usage: completion.usage,
        credits: charge.credits,
        transactionId: charge.transactionId ?? null,
      });
    }
  }
  return out;
}

/** `assistant` for each answer and `ai_checked_at` on every key sent: never paid for twice. */
async function storeAnswers(
  orgId: string,
  sent: readonly string[],
  answers: ReturnType<typeof classifyFrom>,
  stored: Map<string, Record<string, any>>,
  at: string,
): Promise<void> {
  const byKey = new Map(answers.map((a) => [a.key, a]));
  const changed: Array<Record<string, unknown>> = [];
  const fresh: Array<Record<string, unknown>> = [];
  for (const key of sent) {
    const a = byKey.get(key);
    const data = { ai_checked_at: at, ...(a ? { assistant: { kind: a.kind, category: a.category, at } } : {}) };
    const was = stored.get(key);
    if (was) changed.push({ id: was.id, ...data });
    else fresh.push({ organization: orgId, payee_key: key, direction: "out", key: memoryKey(orgId, "out", key), label: null, answers: [], total: 0, ...data });
  }
  const d = getTypedDirectus();
  if (changed.length) await d.request((sdk as any).updateItemsBatch(MEMORY_COLLECTION, changed));
  if (fresh.length) {
    const made = (await d.request((sdk as any).createItems(MEMORY_COLLECTION, fresh, { fields: ["id", "payee_key"] }))) as any[];
    for (const m of made ?? []) if (m?.payee_key) stored.set(String(m.payee_key), m);
  }
}

/**
 * The automatic run after a sync or an import that brought rows: one read of
 * the setting, then `classifyPayees` when it is `auto`. Never throws.
 */
export async function classifyAfterImport(orgId: string | null | undefined, brought: number): Promise<void> {
  if (!orgId || !(brought > 0)) return;
  try {
    const read = (await readItemsBatch({
      org: { collection: "hoa_organizations", fields: ["id", "bank_learner_ai"], filter: { id: { _eq: orgId } }, limit: 1 },
    } as any)) as Record<string, any[]>;
    if (learnerAiSetting(read.org?.[0]?.bank_learner_ai) !== "auto") return;
    await classifyPayees({ orgId, mode: "auto" });
  } catch (e) {
    const err = e as any;
    console.error("[bank-learner] assistant skipped:", err?.name ?? "Error", err?.statusCode ?? "");
  }
}
