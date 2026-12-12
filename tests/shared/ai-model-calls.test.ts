/**
 * audit:ai-access knows a model call by name (AI_MODEL_CALLS). A new helper
 * that uses a provider has to be named there, or a route could call it with no
 * gate and no per-person cap.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { AI_MODEL_CALLS } from "../../scripts/lib/audit-matchers";
import { blankComments } from "../../scripts/lib/audit-kit";

/** The providers themselves, the meter, and indexing on write (no person's AI surface). */
const NOT_HELPERS = ["llm", "ai-wallet.ts", "voyage.ts", "anthropic.ts", "rag-ingest.ts", "ledger-index.ts"];
const USES = /\b(getLlmProvider\(|chargeForCompletion\(|chargeForEmbedding\(|await embed\()/;

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (NOT_HELPERS.includes(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });

describe("AI_MODEL_CALLS", () => {
  it("names an export of every server util that calls a model", () => {
    const missed = files("core/server/utils").filter((file) => {
      const code = blankComments(readFileSync(file, "utf8"), "ts");
      return USES.test(code) && !AI_MODEL_CALLS.some((name) => new RegExp(`export (async )?function ${name}\\b`).test(code));
    });
    expect(missed).toEqual([]);
  });
});
