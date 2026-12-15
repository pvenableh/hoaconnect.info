/**
 * Paste into blocks (docs/plan-meeting-papers.md §4): what arrives on the
 * clipboard from Word, Google Docs, an email client or a plain editor becomes
 * sections, nested items, paragraphs and callouts.
 *
 *   A heading (h1–h4, Word's heading styles, a short line in capitals, ending in
 *   a colon, or one that is wholly bold)            → Section
 *   A list (ul/ol, Word's MsoListParagraph, or lines starting with a number,
 *   letter or bullet; indent and mark type set depth) → Items, nested
 *   A table: two columns                            → Key figures callout
 *            any other                              → a Note per row, flagged
 *   Anything else, split on blank lines             → Paragraphs
 *
 * The HTML is read by a small tolerant tokenizer written here: it builds a tree
 * of tags and text and nothing more. It never goes through a DOM, so nothing in
 * it is executed, fetched or rendered (scripts, styles, images, handlers and
 * links are all dropped). Formatting, fonts, colours and images do not survive.
 *
 * Pure: no Nuxt, no DOM.
 */
import { PAPER_LIMITS, PaperLimitError, normalizeBlocks, type NormalizeOptions, type PaperBlock } from "./blocks";
import { countBlocks } from "./edit";

export interface PasteInput {
  html?: string | null;
  text?: string | null;
}

export interface PasteCounts {
  sections: number;
  items: number;
  paragraphs: number;
  callouts: number;
}

export interface PasteResult {
  blocks: PaperBlock[];
  /** Every block, nested items included: "42 blocks from your paste". */
  count: number;
  counts: PasteCounts;
  /** Table rows that came in as notes and are worth a look. */
  flagged: number;
  /** Things the writer should know, in plain words. */
  notes: string[];
  /** A limit the paste broke, said in words; null when it fits. */
  error: string | null;
  from: "html" | "text";
}

// ---------------------------------------------------------------------------
// HTML → tree

interface HNode {
  tag: string;
  attrs: Record<string, string>;
  kids: HChild[];
}
type HChild = HNode | string;
const isNode = (c: HChild): c is HNode => typeof c !== "string";

const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "wbr", "col", "area", "base", "embed", "source", "track"]);
/** Tags whose whole content is dropped, never read. */
const DROP = /<(script|style|head|title|xml|template|iframe|object|noscript|svg|math|select|textarea)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK = new Set([
  "p", "div", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
  "pre", "section", "article", "aside", "header", "footer", "main", "nav", "address", "center", "figure", "figcaption", "form", "fieldset", "dl", "dt", "dd", "hr",
]);

const NAMED: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—",
  hellip: "…", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", deg: "°", times: "×", frac12: "½", euro: "€", pound: "£", sect: "§",
};

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,8}));/g, (m, dec, hex, name) => {
    if (name) return NAMED[name] ?? NAMED[name.toLowerCase()] ?? m;
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    if (!Number.isFinite(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "";
    return String.fromCodePoint(code);
  });
}

function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

/** The part of a clipboard document that was copied (Windows and macOS mark it), else all of it. */
function fragmentOf(html: string): string {
  const start = html.search(/<!--\s*StartFragment\s*-->/i);
  const end = html.search(/<!--\s*EndFragment\s*-->/i);
  return start >= 0 && end > start ? html.slice(start, end) : html;
}

export function parseHtml(input: string): HNode {
  let src = fragmentOf(input);
  // Word's "not a list marker" conditionals hold the typed "1." and bullet glyphs: drop them and what they wrap.
  src = src.replace(/<!\[if\s+!supportLists\]>[\s\S]*?<!\[endif\]>/gi, "");
  src = src.replace(/<!--[\s\S]*?-->/g, "").replace(/<![^>]*>/g, "").replace(/<\?[^>]*>/g, "");
  src = src.replace(DROP, "");
  const root: HNode = { tag: "#root", attrs: {}, kids: [] };
  const stack: HNode[] = [root];
  const top = () => stack[stack.length - 1]!;
  const inside = (tags: string[], stopAt: string[]): number => {
    for (let i = stack.length - 1; i > 0; i--) {
      const t = stack[i]!.tag;
      if (tags.includes(t)) return i;
      if (stopAt.includes(t)) return -1;
    }
    return -1;
  };

  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined) {
      top().kids.push(decodeEntities(m[4]));
      continue;
    }
    if (m[2] === undefined) {
      top().kids.push("<");
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    // Implied closes, as a browser does them: a new p closes an open p; li closes li; td/th and tr likewise.
    if (tag === "li") {
      const i = inside(["li"], ["ul", "ol"]);
      if (i > 0) stack.length = i;
    } else if (tag === "td" || tag === "th") {
      const i = inside(["td", "th"], ["tr", "table"]);
      if (i > 0) stack.length = i;
    } else if (tag === "tr") {
      const i = inside(["tr"], ["table"]);
      if (i > 0) stack.length = i;
    } else if (BLOCK.has(tag) && top().tag === "p") {
      stack.length -= 1;
    }
    const node: HNode = { tag, attrs: parseAttrs(m[3] ?? ""), kids: [] };
    top().kids.push(node);
    const selfClosed = (m[3] ?? "").trimEnd().endsWith("/");
    if (!VOID.has(tag) && !selfClosed) stack.push(node);
  }
  return root;
}

// ---------------------------------------------------------------------------
// Building blocks

type Raw = Record<string, any>;
interface RawItem {
  type: "item";
  text: string;
  children: RawItem[];
}
interface Mark {
  indent: number;
  kind: "num" | "alpha" | "bullet";
}

interface Ctx {
  out: Raw[];
  /** The open path of items, by depth. */
  path: RawItem[];
  /** The marks that built the path from typed lines. */
  marks: Mark[];
  flagged: number;
  tooDeep: boolean;
}

const newCtx = (): Ctx => ({ out: [], path: [], marks: [], flagged: 0, tooDeep: false });

/** Anything that is not an item ends the open list. */
function pushBlock(ctx: Ctx, block: Raw) {
  ctx.out.push(block);
  ctx.path = [];
  ctx.marks = [];
}

function addItem(ctx: Ctx, wanted: number, text: string) {
  if (wanted > PAPER_LIMITS.depth) ctx.tooDeep = true;
  const depth = Math.max(1, Math.min(wanted, ctx.path.length + 1, PAPER_LIMITS.depth));
  ctx.path.length = depth - 1;
  const item: RawItem = { type: "item", text, children: [] };
  if (depth === 1) ctx.out.push(item);
  else ctx.path[depth - 2]!.children.push(item);
  ctx.path.push(item);
  if (ctx.marks.length > ctx.path.length) ctx.marks.length = ctx.path.length;
}

// A marker that opens a list line: "1." "2)" "a." "(b)" "iv." "-" "•" "–".
const MARK = /^(\s*)(?:(\d{1,3}[.)])|([A-Za-z][.)]|[ivxIVX]{2,5}[.)]|\([A-Za-z]{1,5}\))|(\(\d{1,3}\))|([-*•·▪◦■□○●–—]))\s+(?=\S)/;

function markOf(line: string): { indent: number; kind: Mark["kind"]; rest: string } | null {
  const m = MARK.exec(line);
  if (!m) return null;
  const kind: Mark["kind"] = m[2] || m[4] ? "num" : m[3] ? "alpha" : "bullet";
  const indent = (m[1] ?? "").replace(/\t/g, "    ").length;
  return { indent, kind, rest: line.slice(m[0].length).trim() };
}

/** Lines of typed marks, in the order they came: depth from indent, then from the kind of mark. */
function addMarked(ctx: Ctx, indent: number, kind: Mark["kind"], text: string) {
  const marks = ctx.marks;
  while (marks.length && marks[marks.length - 1]!.indent > indent) marks.pop();
  let at = -1;
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i]!.indent === indent && marks[i]!.kind === kind) {
      at = i;
      break;
    }
  }
  if (at >= 0) marks.length = at + 1;
  else marks.push({ indent, kind });
  addItem(ctx, marks.length, text);
  // addItem may have held the depth lower than the marks say (a list can only start at one).
  if (marks.length > ctx.path.length) marks.length = ctx.path.length;
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** A short line that is plainly a heading, as its title; null for any other line. */
export function headingOf(line: string, allBold = false): string | null {
  const t = line.trim();
  if (!t || t.length > 80 || words(t) > 12) return null;
  if (/:$/.test(t)) {
    const title = t.replace(/:+$/, "").trim();
    return title || null;
  }
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 3 && t === t.toUpperCase() && !/[.,;!?]$/.test(t)) return t;
  if (allBold && !/[.,;!?]$/.test(t) && letters.length >= 2) return t;
  return null;
}

/** Plain text, line by line: paragraphs between blank lines, list lines as items. */
function emitText(ctx: Ctx, text: string, allBold = false) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let para: string[] = [];
  let lastIndent = 0;
  const flush = () => {
    if (!para.length) return;
    if (para.length === 1) {
      const title = headingOf(para[0]!, allBold);
      if (title) pushBlock(ctx, { type: "section", title });
      else pushBlock(ctx, { type: "paragraph", text: para[0] });
    } else pushBlock(ctx, { type: "paragraph", text: para.join("\n") });
    para = [];
  };
  for (const raw of lines) {
    const line = raw.replace(/[ \t\u00a0]+$/, "");
    if (!line.trim()) {
      flush();
      continue;
    }
    const mark = markOf(line);
    if (mark) {
      flush();
      addMarked(ctx, mark.indent, mark.kind, mark.rest);
      lastIndent = mark.indent;
      continue;
    }
    const indent = (/^[ \t]*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;
    // A wrapped line under a list item, indented past its mark, belongs to that item.
    if (!para.length && ctx.path.length && indent > lastIndent) {
      const item = ctx.path[ctx.path.length - 1]!;
      item.text = `${item.text} ${line.trim()}`.trim();
      continue;
    }
    para.push(line.trim());
  }
  flush();
}

// ---------------------------------------------------------------------------
// HTML walk

interface Seg {
  t: string;
  bold: boolean;
}

function boldOf(node: HNode, inherited: boolean): boolean {
  const style = node.attrs.style ?? "";
  const w = /font-weight\s*:\s*([a-z0-9]+)/i.exec(style)?.[1]?.toLowerCase();
  if (w) {
    if (w === "bold" || w === "bolder") return true;
    if (w === "normal" || w === "lighter") return false;
    const n = Number(w);
    if (Number.isFinite(n)) return n >= 600;
  }
  if (node.tag === "b" || node.tag === "strong" || /^h[1-6]$/.test(node.tag)) return true;
  return inherited;
}

function hasBlock(node: HNode): boolean {
  return node.kids.some((k) => isNode(k) && (BLOCK.has(k.tag) || hasBlock(k)));
}

/** Text of a node's inline content: `<br>` is a line break, runs of space are one. */
function inlineSegs(node: HNode, bold: boolean, into: Seg[] = []): Seg[] {
  for (const k of node.kids) {
    if (!isNode(k)) {
      into.push({ t: k.replace(/[\s\u00a0]+/g, " "), bold });
    } else if (k.tag === "br") into.push({ t: "\n", bold });
    else if (k.tag === "img" || k.tag === "hr") continue;
    else if (BLOCK.has(k.tag)) {
      // Blocks inside a list item (Google Docs wraps its text in a p): keep their words apart.
      into.push({ t: " ", bold });
      inlineSegs(k, boldOf(k, bold), into);
      into.push({ t: " ", bold });
    } else inlineSegs(k, boldOf(k, bold), into);
  }
  return into;
}

function runText(segs: Seg[]): { text: string; allBold: boolean } {
  const raw = segs.map((s) => s.t).join("");
  const text = raw
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
  const letters = segs.filter((s) => /[A-Za-z0-9]/.test(s.t));
  return { text, allBold: letters.length > 0 && letters.every((s) => s.bold) };
}

const oneLine = (node: HNode) => runText(inlineSegs(node, boldOf(node, false))).text.replace(/\s*\n\s*/g, " ").trim();

const isWordList = (node: HNode) => /MsoList/i.test(node.attrs.class ?? "") || /mso-list\s*:\s*(?!none)[^;]*\blevel\d/i.test(node.attrs.style ?? "");
const wordLevel = (node: HNode) => Number(/level(\d+)/i.exec(node.attrs.style ?? "")?.[1] ?? 1) || 1;
const isWordHeading = (node: HNode) => /^Mso(Title|Subtitle|Heading)/i.test(node.attrs.class ?? "");
/** A typed or Word marker left at the front of a list line's text. */
const stripMark = (text: string) => text.replace(/^\s*(?:\d{1,3}[.)]|[A-Za-z][.)]|[ivxIVX]{2,5}[.)]|[-*•·▪◦■□○●–—§Ø])\s+/, "").trim();

function walkFlow(parent: HNode, ctx: Ctx) {
  let run: Seg[] = [];
  const flush = () => {
    if (!run.length) return;
    const { text, allBold } = runText(run);
    run = [];
    if (text) emitText(ctx, text, allBold);
  };

  for (const k of parent.kids) {
    if (!isNode(k)) {
      run.push({ t: k.replace(/[\s\u00a0]+/g, " "), bold: boldOf(parent, false) });
      continue;
    }
    const tag = k.tag;
    if (tag === "br") {
      run.push({ t: "\n", bold: false });
    } else if (tag === "hr" || tag === "img") {
      flush();
    } else if (/^h[1-4]$/.test(tag)) {
      flush();
      const title = oneLine(k);
      if (title) pushBlock(ctx, { type: "section", title });
    } else if (tag === "ul" || tag === "ol") {
      flush();
      walkList(k, 1, ctx);
    } else if (tag === "table") {
      flush();
      walkTable(k, ctx);
    } else if (BLOCK.has(tag) || hasBlock(k)) {
      flush();
      if ((tag === "p" || tag === "div") && !hasBlock(k)) {
        if (isWordList(k)) {
          const text = stripMark(oneLine(k));
          if (text) addItem(ctx, wordLevel(k), text);
        } else if (isWordHeading(k)) {
          const title = oneLine(k);
          if (title) pushBlock(ctx, { type: "section", title });
        } else {
          // A paragraph is a leaf: its lines go through the same reader as plain text.
          const { text, allBold } = runText(inlineSegs(k, boldOf(k, false)));
          if (text) emitText(ctx, text, allBold);
        }
      } else if (tag === "li" || tag === "dt" || tag === "dd") {
        // A stray list item with no list around it.
        const text = oneLine(k);
        if (text) addItem(ctx, 1, text);
      } else {
        walkFlow(k, ctx);
      }
      flush();
    } else {
      // Inline element: its text joins the run.
      inlineSegs({ ...k, kids: [k] }, boldOf(parent, false), run);
    }
  }
  flush();
}

/** A `ul`/`ol` at `depth`: its `li`s, and lists inside them or (Google Docs) beside them. */
function walkList(list: HNode, depth: number, ctx: Ctx) {
  for (const k of list.kids) {
    if (!isNode(k)) continue;
    if (k.tag === "ul" || k.tag === "ol") {
      walkList(k, depth + 1, ctx);
    } else if (k.tag === "li") {
      const own: HNode = { ...k, kids: k.kids.filter((c) => !(isNode(c) && (c.tag === "ul" || c.tag === "ol"))) };
      const text = stripMark(oneLine(own));
      if (text) addItem(ctx, depth, text);
      for (const c of k.kids) if (isNode(c) && (c.tag === "ul" || c.tag === "ol")) walkList(c, depth + 1, ctx);
    }
  }
}

function rowsOf(table: HNode): HNode[] {
  const rows: HNode[] = [];
  const visit = (n: HNode) => {
    for (const k of n.kids) {
      if (!isNode(k)) continue;
      if (k.tag === "tr") rows.push(k);
      else if (k.tag === "thead" || k.tag === "tbody" || k.tag === "tfoot") visit(k);
    }
  };
  visit(table);
  return rows;
}
const cellsOf = (row: HNode) => row.kids.filter((c): c is HNode => isNode(c) && (c.tag === "td" || c.tag === "th"));

function walkTable(table: HNode, ctx: Ctx) {
  const rows = rowsOf(table);
  if (!rows.length) return;
  const grid = rows.map(cellsOf).filter((c) => c.length);
  if (!grid.length) return;
  // A layout table (one cell, or cells holding lists, headings or tables) is only a frame: read what is in it.
  const layout = grid.some((cells) => cells.some((c) => c.kids.some((x) => isNode(x) && (x.tag === "table" || x.tag === "ul" || x.tag === "ol" || /^h[1-6]$/.test(x.tag)))));
  if (layout || (grid.length === 1 && grid[0]!.length === 1)) {
    for (const cells of grid) for (const c of cells) walkFlow(c, ctx);
    return;
  }
  const text = grid.map((cells) => cells.map((c) => oneLine(c)));
  const cols = Math.max(...text.map((r) => r.length));
  const header = grid[0]!.every((c) => c.tag === "th") || rows[0]!.tag === "tr" && table.kids.some((k) => isNode(k) && k.tag === "thead" && k.kids.includes(rows[0]!));
  const body = header ? text.slice(1) : text;
  const live = body.filter((r) => r.some(Boolean));
  if (!live.length) return;
  if (cols === 2) {
    pushBlock(ctx, { type: "callout", kind: "figures", rows: live.map((r) => ({ label: r[0] ?? "", value: r[1] ?? "" })) });
    return;
  }
  const names = header ? text[0]! : null;
  for (const r of live) {
    const cells = r.map((v, i) => ({ v, h: names?.[i] ?? "" })).filter((c) => c.v);
    const note = names ? cells.map((c) => (c.h ? `${c.h}: ${c.v}` : c.v)).join("; ") : cells.map((c) => c.v).join(" · ");
    pushBlock(ctx, { type: "callout", kind: "note", text: note });
    ctx.flagged++;
  }
}

// ---------------------------------------------------------------------------
// Entry points

const STRUCTURE = /<(ul|ol|li|table|h[1-6])[\s>]|MsoList|mso-list|MsoHeading|MsoTitle|docs-internal-guid|urn:schemas-microsoft-com/i;

function countsOf(blocks: readonly PaperBlock[]): PasteCounts {
  const c: PasteCounts = { sections: 0, items: 0, paragraphs: 0, callouts: 0 };
  const walk = (items: readonly { children: any[] }[]) => {
    for (const i of items) {
      c.items++;
      walk(i.children);
    }
  };
  for (const b of blocks) {
    if (b.type === "section") c.sections++;
    else if (b.type === "paragraph") c.paragraphs++;
    else if (b.type === "callout") c.callouts++;
    else walk([b]);
  }
  return c;
}

/** Plain-text paste: the blocks it makes, before the limits are checked. */
function rawFromText(text: string): { raw: Raw[]; flagged: number; tooDeep: boolean } {
  const ctx = newCtx();
  emitText(ctx, text);
  return { raw: ctx.out, flagged: 0, tooDeep: ctx.tooDeep };
}

function rawFromHtml(html: string): { raw: Raw[]; flagged: number; tooDeep: boolean } {
  const ctx = newCtx();
  walkFlow(parseHtml(html), ctx);
  return { raw: ctx.out, flagged: ctx.flagged, tooDeep: ctx.tooDeep };
}

/**
 * Whatever the clipboard held, as blocks. HTML is read when it has structure
 * (a list, table, heading, or Word's or Google's own markup); otherwise the plain
 * text is, which keeps an email's or an editor's blank lines. The result says how
 * many blocks there are, what to look at, and — when a limit is broken — which.
 */
export function pasteToBlocks(input: PasteInput, options: NormalizeOptions = {}): PasteResult {
  const html = (input.html ?? "").trim();
  const text = (input.text ?? "").trim();
  const useHtml = !!html && (STRUCTURE.test(html) || !text);
  let from: "html" | "text" = useHtml ? "html" : "text";
  let read = useHtml ? rawFromHtml(html) : rawFromText(text);
  // HTML that said nothing is no reason to lose plain text that did.
  if (useHtml && !read.raw.length && text) {
    read = rawFromText(text);
    from = "text";
  }

  const notes: string[] = [];
  let blocks: PaperBlock[] = [];
  let error: string | null = null;
  try {
    blocks = normalizeBlocks(read.raw, options);
  } catch (e) {
    if (e instanceof PaperLimitError) error = e.message;
    else throw e;
  }
  if (read.tooDeep) notes.push(`Lists nest ${PAPER_LIMITS.depth} levels at most, so the deeper lines were brought up to level ${PAPER_LIMITS.depth}.`);
  if (read.flagged) notes.push(`${read.flagged} table ${read.flagged === 1 ? "row" : "rows"} came in as notes. Take a look.`);
  return { blocks, count: countBlocks(blocks), counts: countsOf(blocks), flagged: read.flagged, notes, error, from };
}

/** The paste's size against the paper it joins; the sentence says which limit, or null when it fits. */
export function pasteFitsReason(existing: readonly PaperBlock[], pasted: readonly PaperBlock[]): string | null {
  const have = countBlocks(existing);
  const add = countBlocks(pasted);
  if (have + add <= PAPER_LIMITS.blocks) return null;
  return `A paper holds at most ${PAPER_LIMITS.blocks} blocks. This one has ${have} and the paste adds ${add}.`;
}

/** The one-line summary: "5 sections · 18 items · 17 paragraphs · 2 callouts". */
export function pasteSummary(c: PasteCounts): string {
  const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");
  return [part(c.sections, "section", "sections"), part(c.items, "item", "items"), part(c.paragraphs, "paragraph", "paragraphs"), part(c.callouts, "callout", "callouts")]
    .filter(Boolean)
    .join(" · ");
}
