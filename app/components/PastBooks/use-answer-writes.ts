/**
 * Past Years' writes that label many rows at once
 * (docs/spec-past-years-answer-list.md §13), in as many `lines/bulk` requests
 * as the route needs. Each answers the rows that took the label and whether all
 * did: a refusal part way stops there. `send` is the worksheet's one write.
 */
import { toast } from "vue-sonner";
import type { Part } from "./answer-list";
import type { PastRow } from "./past-years";

export interface Written {
  /** The rows that took the label, both sides of a transfer. */
  ids: string[];
  all: boolean;
}

const URL = "/api/org/past-books/lines/bulk";
/** The most rows the route takes. */
const ROWS_A_REQUEST = 500;
/** The most pairs in one request: both sides stay within the route's 500 rows. */
const PAIRS_A_REQUEST = 200;

export function useAnswerWrites(given: {
  send: (key: string, url: string, method: "POST", body: Record<string, unknown>) => Promise<boolean>;
  rows: () => readonly PastRow[];
  orgId: () => string | null | undefined;
}) {
  const post = (key: string, body: Record<string, unknown>) => given.send(key, URL, "POST", { orgId: given.orgId(), ...body });

  /** One label on many rows. No toast: the caller says what happened. */
  async function labelMany(key: string, rowIds: readonly string[], label: Record<string, unknown>): Promise<Written> {
    const ids: string[] = [];
    for (let i = 0; i < rowIds.length; i += ROWS_A_REQUEST) {
      const chunk = rowIds.slice(i, i + ROWS_A_REQUEST);
      if (!(await post(key, { rowIds: chunk, label }))) break;
      ids.push(...chunk);
    }
    return { ids, all: ids.length === rowIds.length };
  }

  /** A payee's answer, part by part; the first part refused stops the rest. */
  async function labelPayee(parts: readonly Part[]): Promise<Written> {
    const ids: string[] = [];
    let all = true;
    for (const part of parts) {
      if ("rows" in part) {
        for (let i = 0; i < part.rows.length; i += ROWS_A_REQUEST) {
          const chunk = part.rows.slice(i, i + ROWS_A_REQUEST);
          if (!(await post("payee", { rows: chunk }))) {
            all = false;
            break;
          }
          ids.push(...chunk.map((r) => r.rowId));
        }
      } else {
        const took = await labelMany("payee", part.rowIds, part.label);
        ids.push(...took.ids);
        all = took.all;
      }
      if (!all) break;
    }
    if (ids.length) toast.success(`${ids.length} ${ids.length === 1 ? "row" : "rows"} labelled`);
    return { ids, all };
  }

  const saidTransfers = (done: number) => {
    if (done) toast.success(`${done.toLocaleString("en-US")} ${done === 1 ? "transfer" : "transfers"} labelled`);
  };

  /** One side of each pair; the route labels the other. */
  async function confirmPairs(pairIds: readonly string[]): Promise<Written> {
    const ids: string[] = [];
    let done = 0;
    for (let i = 0; i < pairIds.length; i += PAIRS_A_REQUEST) {
      const sent = pairIds.slice(i, i + PAIRS_A_REQUEST).flatMap((id) => {
        const r = given.rows().find((x) => x.id === id);
        const s = r?.suggestion;
        return r && s ? [{ rowId: id, lines: [{ amount: r.amount, kind: "transfer", otherRow: s.otherRow, suggestedFrom: s.suggestedFrom, suggestedReason: s.suggestedReason ?? null }] }] : [];
      });
      // Read before the write, which drops the suggestion.
      const sides = sent.flatMap((x) => [x.rowId, ...(x.lines[0]!.otherRow ? [x.lines[0]!.otherRow] : [])]);
      if (!(await post("transfers", { rows: sent }))) break;
      done += sent.length;
      ids.push(...sides);
    }
    saidTransfers(done);
    return { ids: [...new Set(ids)], all: done === pairIds.length };
  }

  /** A transfer with an account that is not in HOA Connect: still a transfer, with a note saying whose (C11). */
  async function leaveOut(groups: ReadonlyArray<{ rowIds: string[]; note: string }>): Promise<Written> {
    const ids: string[] = [];
    let all = true;
    for (const { rowIds, note } of groups) {
      const took = await labelMany("transfers", rowIds, { kind: "transfer", note });
      ids.push(...took.ids);
      all = took.all;
      if (!all) break;
    }
    saidTransfers(ids.length);
    return { ids, all };
  }

  return { labelMany, labelPayee, confirmPairs, leaveOut };
}
