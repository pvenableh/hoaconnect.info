/**
 * Meeting papers: the block model (docs/plan-meeting-papers.md §2, §8).
 *
 * An agenda or a set of minutes is one ordered array of blocks, saved whole on
 * one hoa_meeting_papers row. Every block holds plain text; nothing here is ever
 * rendered as HTML. `normalizeBlocks` is the only door blocks come in by (the
 * PUT route, the converter, the paste module to come): it strips anything that is
 * not a known field, gives every block a stable id for the editor, and enforces
 * the limits below.
 *
 * Pure: no Nuxt, no Directus.
 */

export type PaperKind = "agenda" | "minutes";
export type PaperStatus = "draft" | "posted" | "approved";
export const PAPER_KINDS: readonly PaperKind[] = ["agenda", "minutes"];

export const PAPER_LIMITS = {
  /** Every block counted, nested items included. */
  blocks: 400,
  paragraph: 20000,
  rows: 50,
  /** An item, its children, theirs: three levels. */
  depth: 3,
  title: 300,
  itemText: 500,
  presenter: 120,
  note: 1000,
  cell: 500,
  tally: 40,
} as const;

export type DecisionResult = "passed" | "failed" | "tabled";
export const DECISION_RESULTS: readonly DecisionResult[] = ["passed", "failed", "tabled"];
export type CalloutKind = "decisions" | "actions" | "figures" | "note";
export const CALLOUT_KINDS: readonly CalloutKind[] = ["decisions", "actions", "figures", "note"];

export interface SectionBlock {
  id: string;
  type: "section";
  title: string;
}

export interface ItemBlock {
  id: string;
  type: "item";
  text: string;
  /** Optional detail, absent rather than empty. */
  presenter?: string;
  /** Minutes allotted. */
  minutes?: number;
  note?: string;
  /** The id of an earlier meeting whose minutes this line points to ("Review and approval of past minutes"). Offered by the editor, never forced. */
  minutesMeeting?: string;
  /** The id of the board approval this item is the motion for (docs/spec-decision-track.md, slice 2). Set by the board approval routes, never typed. */
  approval?: string;
  children: ItemBlock[];
}

export interface ParagraphBlock {
  id: string;
  type: "paragraph";
  text: string;
}

export interface DecisionRow {
  id: string;
  decision: string;
  movedBy: string;
  seconded: string;
  result: DecisionResult | null;
  /** "4 to 1". */
  tally?: string;
  /** The id of the board approval this row was written from: the row is its record, kept by the vote route and never typed twice. */
  approval?: string;
}
export interface ActionRow {
  id: string;
  action: string;
  owner: string;
  due: string;
}
export interface FigureRow {
  id: string;
  label: string;
  value: string;
}

interface CalloutBase {
  id: string;
  type: "callout";
  title?: string;
}
export type DecisionsCallout = CalloutBase & { kind: "decisions"; rows: DecisionRow[] };
export type ActionsCallout = CalloutBase & { kind: "actions"; rows: ActionRow[] };
export type FiguresCallout = CalloutBase & { kind: "figures"; rows: FigureRow[] };
/** A boxed paragraph: its one text cell is `text`. */
export type NoteCallout = CalloutBase & { kind: "note"; text: string };
export type CalloutBlock = DecisionsCallout | ActionsCallout | FiguresCallout | NoteCallout;

export type PaperBlock = SectionBlock | ItemBlock | ParagraphBlock | CalloutBlock;

/** A block the editor or the converter has not given an id yet. */
export type NormalizeOptions = { newId?: () => string };

/** The input broke a limit. The message says which, in words a member of the board can act on. */
export class PaperLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaperLimitError";
  }
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** A fresh block id. Not a secret; only unique within a paper. */
export function newBlockId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return `b_${c.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  return `b_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A string clamped by rejection: over `max` is an error, not a silent cut. */
function str(v: unknown, max: number, what: string): string {
  const s = typeof v === "string" ? v : v == null ? "" : String(v);
  if (s.length > max) throw new PaperLimitError(`${what} is over ${max.toLocaleString("en-US")} characters.`);
  return s;
}

/** A trimmed single-line string (cells, titles): line breaks fold to spaces. */
function line(v: unknown, max: number, what: string): string {
  return str(v, max, what).replace(/\s*[\r\n]+\s*/g, " ").trim();
}

function optLine(v: unknown, max: number, what: string): string | undefined {
  const s = line(v, max, what);
  return s ? s : undefined;
}

class Ctx {
  count = 0;
  seen = new Set<string>();
  constructor(readonly newId: () => string) {}
  bump() {
    if (++this.count > PAPER_LIMITS.blocks) throw new PaperLimitError(`A paper holds at most ${PAPER_LIMITS.blocks} blocks.`);
  }
  id(raw: unknown): string {
    let id = typeof raw === "string" && ID_RE.test(raw) && !this.seen.has(raw) ? raw : "";
    while (!id || this.seen.has(id)) id = this.newId();
    this.seen.add(id);
    return id;
  }
}

function minutesOf(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(Math.round(n), 600);
}

function normalizeItem(raw: Record<string, any>, ctx: Ctx, depth: number): ItemBlock {
  ctx.bump();
  if (depth > PAPER_LIMITS.depth) throw new PaperLimitError(`Items nest ${PAPER_LIMITS.depth} levels at most.`);
  const item: ItemBlock = { id: ctx.id(raw.id), type: "item", text: line(raw.text, PAPER_LIMITS.itemText, "An item"), children: [] };
  const presenter = optLine(raw.presenter, PAPER_LIMITS.presenter, "A presenter");
  if (presenter) item.presenter = presenter;
  const minutes = minutesOf(raw.minutes);
  if (minutes) item.minutes = minutes;
  const note = str(raw.note, PAPER_LIMITS.note, "An item's note").trim();
  if (note) item.note = note;
  if (typeof raw.minutesMeeting === "string" && ID_RE.test(raw.minutesMeeting)) item.minutesMeeting = raw.minutesMeeting;
  if (typeof raw.approval === "string" && ID_RE.test(raw.approval)) item.approval = raw.approval;
  if (Array.isArray(raw.children)) {
    for (const c of raw.children) if (isObj(c)) item.children.push(normalizeItem(c, ctx, depth + 1));
  }
  return item;
}

function rows(raw: unknown): Record<string, any>[] {
  const list = Array.isArray(raw) ? raw.filter(isObj) : [];
  if (list.length > PAPER_LIMITS.rows) throw new PaperLimitError(`A callout holds at most ${PAPER_LIMITS.rows} rows.`);
  return list;
}

function normalizeCallout(raw: Record<string, any>, ctx: Ctx): CalloutBlock | null {
  const kind = raw.kind as CalloutKind;
  if (!CALLOUT_KINDS.includes(kind)) return null;
  ctx.bump();
  const base = { id: ctx.id(raw.id), type: "callout" as const };
  const title = optLine(raw.title, PAPER_LIMITS.title, "A callout title");
  const head = title ? { ...base, title } : base;
  const cell = (v: unknown) => line(v, PAPER_LIMITS.cell, "A cell");
  if (kind === "note") return { ...head, kind, text: str(raw.text, PAPER_LIMITS.paragraph, "A note").trim() };
  const list = rows(raw.rows);
  if (kind === "decisions") {
    return {
      ...head,
      kind,
      rows: list.map((r) => {
        const row: DecisionRow = {
          id: ctx.id(r.id),
          decision: cell(r.decision),
          movedBy: cell(r.movedBy),
          seconded: cell(r.seconded),
          result: DECISION_RESULTS.includes(r.result) ? r.result : null,
        };
        const tally = optLine(r.tally, PAPER_LIMITS.tally, "A tally");
        if (tally) row.tally = tally;
        if (typeof r.approval === "string" && ID_RE.test(r.approval)) row.approval = r.approval;
        return row;
      }),
    };
  }
  if (kind === "actions") {
    return { ...head, kind, rows: list.map((r) => ({ id: ctx.id(r.id), action: cell(r.action), owner: cell(r.owner), due: cell(r.due) })) };
  }
  return { ...head, kind, rows: list.map((r) => ({ id: ctx.id(r.id), label: cell(r.label), value: cell(r.value) })) };
}

/**
 * Whatever came in, as valid blocks: unknown block types dropped, unknown fields
 * stripped, every block (and every callout row) given a unique id, strings
 * checked against the limits. Throws PaperLimitError past a limit (a save is
 * refused, never silently cut). Not an array is an empty paper.
 */
export function normalizeBlocks(raw: unknown, options: NormalizeOptions = {}): PaperBlock[] {
  if (!Array.isArray(raw)) return [];
  const ctx = new Ctx(options.newId ?? newBlockId);
  const out: PaperBlock[] = [];
  for (const b of raw) {
    if (!isObj(b)) continue;
    if (b.type === "section") {
      ctx.bump();
      out.push({ id: ctx.id(b.id), type: "section", title: line(b.title, PAPER_LIMITS.title, "A section title") });
    } else if (b.type === "item") {
      out.push(normalizeItem(b, ctx, 1));
    } else if (b.type === "paragraph") {
      ctx.bump();
      out.push({ id: ctx.id(b.id), type: "paragraph", text: str(b.text, PAPER_LIMITS.paragraph, "A paragraph").replace(/\r\n?/g, "\n").trim() });
    } else if (b.type === "callout") {
      const c = normalizeCallout(b, ctx);
      if (c) out.push(c);
    }
  }
  return out;
}

/** True when a paper has nothing a reader would see. */
export function paperIsEmpty(blocks: readonly PaperBlock[]): boolean {
  return !blocks.some((b) => {
    if (b.type === "section") return !!b.title;
    if (b.type === "item") return true;
    if (b.type === "paragraph") return !!b.text;
    return b.kind === "note" ? !!b.text : b.rows.length > 0;
  });
}

/** Total minutes allotted across every item and child ("55 min planned"). */
export function plannedMinutes(blocks: readonly PaperBlock[]): number {
  const sum = (items: readonly ItemBlock[]): number => items.reduce((n, i) => n + (i.minutes ?? 0) + sum(i.children), 0);
  return blocks.reduce((n, b) => n + (b.type === "item" ? (b.minutes ?? 0) + sum(b.children) : 0), 0);
}
