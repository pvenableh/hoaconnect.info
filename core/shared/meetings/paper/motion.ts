/**
 * A typed motion, recognised (docs/plan-meeting-papers.md §4): "Motion to approve
 * the 2027 budget, moved by Lee, seconded by Park, passed 4-1" is offered as a
 * filled Decisions row. Pattern matching only; no model. The offer can be ignored,
 * so a miss costs nothing and a wrong guess is one click to dismiss.
 *
 * Handled shapes (the words around them can vary):
 *   Motion to approve X, moved by A, seconded by B, passed 4-1.
 *   Motion by A, seconded by B, to approve X. Carried unanimously.
 *   A moved to approve X. B seconded. The motion carried 4 to 1.
 *   A moved that the board approve X; seconded by B; motion failed 2-3.
 *
 * Pure.
 */
import { PAPER_LIMITS, type DecisionResult, type DecisionRow } from "./blocks";

export interface Motion {
  decision: string;
  movedBy: string;
  seconded: string;
  result: DecisionResult | null;
  tally?: string;
}

const NAME = "((?:(?:Director|Dr|Mr|Mrs|Ms|Mx)\\.?\\s+)?[A-Z][\\w.'’-]*(?:\\s+[A-Z][\\w.'’-]*){0,2})";
const STOP = /^(?:Motion|The|It|Seconded|Second|Passed|Carried|Approved|Failed|Tabled|Vote|All|Unanimous|Discussion|Moved|And|Then)$/;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function nameFrom(re: RegExp, text: string): string {
  const m = re.exec(text);
  if (!m?.[1]) return "";
  const parts = m[1].trim().split(/\s+/);
  while (parts.length && STOP.test(parts[parts.length - 1]!.replace(/[.,;]+$/, ""))) parts.pop();
  while (parts.length && STOP.test(parts[0]!)) parts.shift();
  return parts.join(" ").replace(/[.,;]+$/, "");
}

const TALLY = /\b(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})(?:\s*(?:-|–|—|to)\s*(\d{1,3}))?\b/;

function resultOf(text: string): { result: DecisionResult | null; tally?: string } {
  const t = text.toLowerCase();
  let result: DecisionResult | null = null;
  // Said after the motion itself; the decision's own words were taken out before this reads.
  if (/\b(?:did not pass|failed|defeated|rejected|denied|voted down|not carried)\b/.test(t)) result = "failed";
  else if (/\b(?:tabled|postponed|deferred)\b/.test(t)) result = "tabled";
  else if (/\b(?:passed|carried|adopted|motion approved|approved\s+(?:unanimously|\d)|unanimous(?:ly)?)\b/.test(t)) result = "passed";
  const tm = TALLY.exec(text);
  let tally: string | undefined;
  if (tm) tally = tm[3] ? `${tm[1]} to ${tm[2]} to ${tm[3]}` : `${tm[1]} to ${tm[2]}`;
  else if (/\bunanimous(?:ly)?\b/i.test(text)) tally = "unanimous";
  return { result, ...(tally ? { tally } : {}) };
}

const UNTIL =
  "(?=\\s*[,;.]\\s*(?:and\\s+)?(?:moved|seconded|second\\b|passed|carried|failed|tabled|defeated|motion|vote|the\\s+motion|approved|adopted|unanimous|\\d)|\\s*[.;]\\s|\\s*[.;]?$)";

function decisionOf(text: string): string {
  // "Motion to X", "moved to X", "moved that X", "… seconded by B, to X"
  const patterns = [
    new RegExp(`\\b(?:motion|moved|moves|move)\\s+(?:by\\s+${NAME},?\\s+(?:seconded\\s+by\\s+${NAME},?\\s+)?)?(?:to|that)\\s+(.+?)${UNTIL}`, "i"),
    new RegExp(`\\bseconded\\s+by\\s+${NAME},?\\s+(?:to|that)\\s+(.+?)${UNTIL}`, "i"),
    new RegExp(`\\bmoved\\s+by\\s+${NAME},?\\s+(?:seconded\\s+by\\s+${NAME},?\\s+)?(?:to|that)\\s+(.+?)${UNTIL}`, "i"),
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    const got = m?.[m.length - 1];
    if (got && clean(got).length >= 3) return clean(got);
  }
  return "";
}

/** A sentence-case decision: "approve the 2027 budget" → "Approve the 2027 budget". */
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * The motion in a typed line, or null when it does not read as one. A motion needs
 * the word "motion" or "moved", a decision, and at least a mover, a seconder or a
 * result, so an ordinary sentence that says "motion" in passing is left alone.
 */
export function parseMotion(raw: string): Motion | null {
  const text = clean(raw.replace(/[“”]/g, '"'));
  if (!text || text.length > 600) return null;
  if (!/\b(?:motion|moved|moves)\b/i.test(text)) return null;

  const movedBy =
    nameFrom(new RegExp(`\\b(?:motion|moved)\\s+by\\s+${NAME}`, "i"), text) ||
    nameFrom(new RegExp(`${NAME}\\s+moved\\b`), text) ||
    nameFrom(new RegExp(`\\bmoved\\s+by\\s+${NAME}`, "i"), text);
  const seconded =
    nameFrom(new RegExp(`\\bsecond(?:ed)?\\s+(?:was\\s+)?by\\s+${NAME}`, "i"), text) ||
    nameFrom(new RegExp(`${NAME}\\s+seconded\\b`), text) ||
    nameFrom(new RegExp(`\\bsecond\\s+(?:from|was)\\s+${NAME}`, "i"), text);
  const rawDecision = decisionOf(text);
  const decision = cap(rawDecision);
  const { result, tally } = resultOf(rawDecision ? text.replace(rawDecision, " ") : text);

  if (!decision) return null;
  if (!movedBy && !seconded && !result) return null;
  const limit = PAPER_LIMITS.cell;
  if (decision.length > limit) return null;
  return { decision, movedBy, seconded, result, ...(tally ? { tally } : {}) };
}

/** The motion as a row ready for a Decisions callout. */
export function motionRow(motion: Motion, id: string): DecisionRow {
  return {
    id,
    decision: motion.decision,
    movedBy: motion.movedBy.slice(0, PAPER_LIMITS.cell),
    seconded: motion.seconded.slice(0, PAPER_LIMITS.cell),
    result: motion.result,
    ...(motion.tally ? { tally: motion.tally.slice(0, PAPER_LIMITS.tally) } : {}),
  };
}
