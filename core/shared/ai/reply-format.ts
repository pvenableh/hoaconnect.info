/**
 * An assistant reply as blocks the panel can draw: paragraphs, bullet and
 * numbered lists, with bold, italics and `[Title §section]` citations inline.
 *
 * The model writes light Markdown (`**bold**`, `- item`, `1. item`, `## Heading`).
 * Shown as plain text those marks appear raw, so they are read here into parts
 * and the template renders each part as text. Nothing becomes HTML, so nothing
 * the model writes can inject markup. Anything this does not recognise stays as
 * the text it was. Pure, so it is tested without a component.
 */

export type ReplyInline =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "em"; value: string }
  | { type: "cite"; value: string };

export type ReplyBlock =
  | { type: "p"; parts: ReplyInline[] }
  | { type: "ul"; items: ReplyInline[][] }
  | { type: "ol"; items: ReplyInline[][]; start: number };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/;

/** `[Title §section]` with a letter in it is a citation (the model is told to cite that way). */
function citations(text: string): ReplyInline[] {
  const re = /\[([^\]\n]{2,90})\]/g;
  const out: ReplyInline[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!/[A-Za-z]/.test(m[1]!)) continue;
    if (m.index > last) out.push({ type: "text", value: text.slice(last, m.index) });
    out.push({ type: "cite", value: m[1]!.trim() });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", value: text.slice(last) });
  return out;
}

/** One line's (or paragraph's) inline parts: **bold** / __bold__, *em* / _em_, then citations in the rest. */
export function replyInline(text: string): ReplyInline[] {
  const re = /\*\*([^*\n][^*\n]*?)\*\*|__([^_\n][^_\n]*?)__|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_\n]*?)_(?![\w_])/g;
  const out: ReplyInline[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(...citations(text.slice(last, m.index)));
    const bold = m[1] ?? m[2];
    if (bold != null) out.push({ type: "bold", value: bold });
    else out.push({ type: "em", value: (m[3] ?? m[4])! });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(...citations(text.slice(last)));
  return out.filter((p) => p.value !== "");
}

/** The reply as blocks. Blank lines end a paragraph; a run of list lines is one list. */
export function replyBlocks(content: string): ReplyBlock[] {
  const lines = String(content ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReplyBlock[] = [];
  let para: string[] = [];

  const flush = () => {
    if (!para.length) return;
    blocks.push({ type: "p", parts: replyInline(para.join("\n")) });
    para = [];
  };

  for (const line of lines) {
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const parts = replyInline((bullet ? bullet[1] : numbered![2])!);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === kind) prev.items.push(parts);
      else if (kind === "ul") blocks.push({ type: "ul", items: [parts] });
      else blocks.push({ type: "ol", items: [parts], start: Number(numbered![1]) || 1 });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "p", parts: [{ type: "bold", value: heading[1]! }] });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}
