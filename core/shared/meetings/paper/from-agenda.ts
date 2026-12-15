/**
 * Minutes started from an agenda (docs/plan-meeting-papers.md §4): each top-level
 * agenda item becomes a section with its children as items under it, ready for
 * notes. An agenda's own sections stay sections. Its paragraphs, callouts and
 * item details (presenter, minutes allotted, notes) are the agenda's, not the
 * minutes', and are left behind. New ids; nothing links back.
 */
import { normalizeBlocks, type NormalizeOptions, type PaperBlock } from "./blocks";

export function minutesFromAgenda(agenda: readonly PaperBlock[], options: NormalizeOptions = {}): PaperBlock[] {
  const raw: Record<string, unknown>[] = [];
  const lift = (items: readonly { text: string; children: any[] }[]): Record<string, unknown>[] =>
    items.map((i) => ({ type: "item", text: i.text, children: lift(i.children) }));
  for (const b of agenda) {
    if (b.type === "section" && b.title.trim()) raw.push({ type: "section", title: b.title });
    else if (b.type === "item" && b.text.trim()) {
      raw.push({ type: "section", title: b.text });
      // The item's children become top-level items, with their own children one level in.
      raw.push(...lift(b.children));
    }
  }
  return normalizeBlocks(raw, options);
}
