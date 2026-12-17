/**
 * Anthropic Message Batches, for the work nobody waits on (half price).
 *
 * A job sends its requests as one batch with a `custom_id` each, and a later
 * poll reads the batch once it has ended. The repo's other model calls go
 * through provider.ts (streaming or tool turns, one at a time); a batch is a
 * different API, so it has its own small client here, built on the same key
 * (`getAnthropic`). Each request forces one tool call, so the answer is an
 * object, not prose to parse.
 *
 * `BatchApi` is the narrow shape the jobs use; tests hand in a stub, so no
 * paid call and no real batch is ever made from a test.
 */
import { getAnthropic } from "../anthropic";
import { MODEL_TIERS } from "#core/shared/ai/credits";
import { RECAP_MAX_OUTPUT_TOKENS, RECAP_SYSTEM, RECAP_TOOL } from "#core/shared/ai/background";

/** The fast model, for every background request. */
export const BATCH_MODEL = MODEL_TIERS.fast;

export interface BatchRequestIn {
  customId: string;
  /** The one user message. */
  prompt: string;
}

export interface BatchOutcome {
  customId: string;
  /** The forced tool call's input; null when the request errored, expired, was canceled or made no call. */
  object: Record<string, any> | null;
  usage: { input_tokens: number; output_tokens: number } | null;
  /** Why there is no object. */
  error?: string;
}

export interface BatchStatus {
  id: string;
  /** "in_progress" | "canceling" | "ended" */
  status: string;
}

export interface BatchApi {
  create(requests: BatchRequestIn[]): Promise<{ id: string }>;
  get(id: string): Promise<BatchStatus>;
  results(id: string): Promise<BatchOutcome[]>;
  cancel(id: string): Promise<void>;
}

/** One request, as the API takes it. */
export function toBatchParams(r: BatchRequestIn) {
  return {
    custom_id: r.customId,
    params: {
      model: BATCH_MODEL,
      max_tokens: RECAP_MAX_OUTPUT_TOKENS,
      system: RECAP_SYSTEM,
      messages: [{ role: "user" as const, content: r.prompt }],
      tools: [RECAP_TOOL],
      tool_choice: { type: "tool" as const, name: RECAP_TOOL.name },
    },
  };
}

/** One result line as an outcome. Pure. */
export function outcomeOf(line: any): BatchOutcome {
  const customId = String(line?.custom_id ?? "");
  const result = line?.result;
  if (result?.type !== "succeeded") {
    const detail = result?.type === "errored" ? `errored: ${result?.error?.error?.type ?? "unknown"}` : String(result?.type ?? "no result");
    return { customId, object: null, usage: null, error: detail };
  }
  const message = result.message;
  const usage = { input_tokens: Number(message?.usage?.input_tokens) || 0, output_tokens: Number(message?.usage?.output_tokens) || 0 };
  const call = (message?.content ?? []).find((b: any) => b?.type === "tool_use");
  const input = call?.input && typeof call.input === "object" ? (call.input as Record<string, any>) : null;
  return { customId, object: input, usage, ...(input ? {} : { error: `no tool call (${message?.stop_reason ?? "unknown"})` }) };
}

let _api: BatchApi | null = null;

/** The real batch API (cached). Throws a 503 when the key is missing. */
export function getBatchApi(): BatchApi {
  if (_api) return _api;
  const batches = (getAnthropic() as any).messages.batches;
  _api = {
    async create(requests) {
      const b = await batches.create({ requests: requests.map(toBatchParams) });
      return { id: String(b.id) };
    },
    async get(id) {
      const b = await batches.retrieve(id);
      return { id: String(b.id), status: String(b.processing_status) };
    },
    async results(id) {
      const out: BatchOutcome[] = [];
      for await (const line of await batches.results(id)) out.push(outcomeOf(line));
      return out;
    },
    async cancel(id) {
      await batches.cancel(id);
    },
  };
  return _api;
}
