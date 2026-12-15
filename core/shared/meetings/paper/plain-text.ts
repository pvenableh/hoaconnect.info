/**
 * A paper as plain lines: the mirror written to hoa_meetings.agenda / .minutes
 * on post (plan §8), so the reminder email, the AI's grounding and anything else
 * that reads those fields keeps working. Fits the meeting body's 20,000 limit.
 */
import type { CalloutBlock, ItemBlock, PaperBlock } from "./blocks";
import { itemLabel } from "./numbering";
import { resultText } from "./decisions";

/** The most hoa_meetings.agenda / .minutes may hold (core/server/utils/meeting-access.ts). */
export const MIRROR_MAX = 20000;

const INDENT = "   ";

function itemLines(item: ItemBlock, depth: number, position: number, out: string[]) {
  const detail = [item.presenter, item.minutes ? `${item.minutes} min` : ""].filter(Boolean).join(", ");
  out.push(`${INDENT.repeat(depth)}${itemLabel(depth, position)} ${item.text}${detail ? ` (${detail})` : ""}`);
  if (item.note) for (const l of item.note.split(/\r?\n/)) out.push(`${INDENT.repeat(depth + 1)}${l}`);
  item.children.forEach((c, i) => itemLines(c, depth + 1, i + 1, out));
}

function calloutLines(c: CalloutBlock): string[] {
  const out: string[] = [];
  if (c.title) out.push(c.title);
  if (c.kind === "note") out.push(...c.text.split(/\r?\n/));
  else if (c.kind === "decisions") {
    for (const r of c.rows) {
      const who = [r.movedBy && `moved by ${r.movedBy}`, r.seconded && `seconded by ${r.seconded}`].filter(Boolean).join(", ");
      const res = resultText(r);
      out.push(`- ${[r.decision, who && `(${who})`, res && `— ${res}`].filter(Boolean).join(" ")}`);
    }
  } else if (c.kind === "actions") {
    for (const r of c.rows) out.push(`- ${[r.action, r.owner && `(${r.owner})`, r.due && `due ${r.due}`].filter(Boolean).join(" ")}`);
  } else {
    for (const r of c.rows) out.push(`- ${r.label}: ${r.value}`);
  }
  return out;
}

/** Blocks separated by a blank line, items and rows by a line break. Cut at MIRROR_MAX on a line boundary. */
export function paperToPlainText(blocks: readonly PaperBlock[]): string {
  const groups: string[][] = [];
  let run: string[] | null = null;
  let top = 0;
  for (const b of blocks) {
    if (b.type === "item") {
      if (!run) groups.push((run = []));
      itemLines(b, 0, ++top, run);
      continue;
    }
    run = null;
    if (b.type === "section") groups.push([b.title]);
    else if (b.type === "paragraph") groups.push(b.text.split("\n"));
    else groups.push(calloutLines(b));
  }
  const text = groups
    .map((g) => g.join("\n").trimEnd())
    .filter(Boolean)
    .join("\n\n");
  if (text.length <= MIRROR_MAX) return text;
  const cut = text.slice(0, MIRROR_MAX);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), 0) || MIRROR_MAX).trimEnd();
}
