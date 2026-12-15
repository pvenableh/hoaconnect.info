/**
 * Decisions at a glance (plan §4): every Decisions row in a set of minutes,
 * gathered in reading order. Drawn from the callouts, never typed twice.
 */
import type { DecisionResult, PaperBlock } from "./blocks";

export interface GatheredDecision {
  /** The row's id, and the callout it sits in. */
  id: string;
  calloutId: string;
  /** The section the callout falls under, when there is one. */
  section: string | null;
  decision: string;
  movedBy: string;
  seconded: string;
  result: DecisionResult | null;
  tally?: string;
}

export const RESULT_LABEL: Record<DecisionResult, string> = { passed: "Passed", failed: "Failed", tabled: "Tabled" };

/** "Passed · 4 to 1", "Tabled", or "" when no result is recorded. A word, never colour alone. */
export function resultText(d: Pick<GatheredDecision, "result" | "tally">): string {
  if (!d.result) return "";
  return d.tally ? `${RESULT_LABEL[d.result]} · ${d.tally}` : RESULT_LABEL[d.result];
}

/** A decision row with nothing in it (the editor keeps a blank one to type into). */
const blank = (d: { decision: string; movedBy: string; seconded: string; result: unknown }) => !d.decision && !d.movedBy && !d.seconded && !d.result;

export function gatherDecisions(blocks: readonly PaperBlock[]): GatheredDecision[] {
  const out: GatheredDecision[] = [];
  let section: string | null = null;
  for (const b of blocks) {
    if (b.type === "section") section = b.title || null;
    else if (b.type === "callout" && b.kind === "decisions") {
      for (const r of b.rows) {
        if (blank(r)) continue;
        out.push({ id: r.id, calloutId: b.id, section, decision: r.decision, movedBy: r.movedBy, seconded: r.seconded, result: r.result, ...(r.tally ? { tally: r.tally } : {}) });
      }
    }
  }
  return out;
}
