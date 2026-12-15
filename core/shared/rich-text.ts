/**
 * Rich text that people write, made safe to show with v-html: a decision's
 * `body`, a comment, a channel message, a request's description, an
 * announcement, a meeting's text in the bell, a community rule.
 *
 * Comments, messages and requests are stored straight from the browser, so a
 * hand-made request can store any HTML at all: whatever renders one passes it
 * through here first, which covers what is already stored. The server routes
 * that store rich text clean it on write too. Not a meeting's agenda or a
 * website inquiry: those are plain text, shown as text elsewhere, where a
 * stored "&amp;" would show.
 *
 * An allowlist that never passes input through: every tag in the output is one
 * this file wrote, from an allowed name and allowed attributes whose values it
 * escaped. Anything else is dropped (a `<script>`, `<style>`, `<iframe>` …
 * with its contents) or kept as escaped text.
 *
 *   tags    what the editors make: paragraphs, headings, lists, quotes, code,
 *           marks, links, images, tables, rules, breaks and @mentions
 *   href    http(s), mailto and tel; a relative path; nothing else
 *   src     https, or the app's asset proxy (/api/directus/assets/<id>). The
 *           editor's own uploads are https Directus asset URLs, so they stay.
 *   style   `text-align`, `color` and `background-color` (a highlight) only,
 *           with plain values; on a table and its columns, the width in px
 *           that dragging a column sets
 *   class   the editors' own on a link and an @mention (CLASSES); any other
 *           could lay text over the page
 *
 * Pure: no DOM, no Directus.
 */

const ALLOWED = new Set([
  "p", "div", "br", "hr", "h1", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s", "strike", "mark", "code", "pre",
  "blockquote", "ul", "ol", "li", "a", "img", "span", "sub", "sup", "table", "colgroup", "col", "thead", "tbody", "tr", "th", "td",
]);
const VOID = new Set(["br", "hr", "img", "col"]);
/** Dropped with everything inside them. */
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "noscript", "template", "textarea", "select", "svg", "math", "title", "head"]);

const ATTRS: Record<string, readonly string[]> = {
  a: ["href", "title", "class"],
  img: ["src", "alt", "title", "width", "height"],
  table: ["style"],
  col: ["style"],
  th: ["colspan", "rowspan", "colwidth", "style"],
  td: ["colspan", "rowspan", "colwidth", "style"],
  p: ["style"],
  h1: ["style"],
  h2: ["style"],
  h3: ["style"],
  h4: ["style"],
  span: ["style", "class", "data-type", "data-id", "data-label"],
  mark: ["style"],
  ol: ["start"],
};

/** The classes the editors set on a link and an @mention. */
const CLASSES: Record<string, string> = { a: "text-primary underline", span: "mention" };

export const escapeText = (s: string) => s.replace(/&(?!(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Plain text (a title, a name) to put inside rich text. */
export const escapeRichText = (s: string) => escapeAttr(s);

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A numeric reference as the browser reads it: out of range or a surrogate is U+FFFD, not a throw. */
const codePoint = (n: number) => (Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "\ufffd");

/** Decode the entities an attacker would use to hide a scheme ("jav&#x61;script:"). */
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => codePoint(Number(d)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;|&newline;/gi, "")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

const ASSET_PATH = /^\/api\/directus\/assets\/[0-9a-f-]{36}(\?[\w=&%.-]*)?$/i;

function safeHref(raw: string): string | null {
  const v = raw.replace(/[\u0000- \u007f]+/g, "");
  if (/^(https?:|mailto:|tel:)/i.test(v)) return raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return null; // javascript:, data:, vbscript: …
  // Protocol-relative: the browser reads a backslash as a slash ("/\\evil.example").
  if (/^[/\\]{2}/.test(v)) return null;
  return raw.trim();
}

function safeSrc(raw: string): string | null {
  const v = raw.trim();
  if (/^https:\/\//i.test(v) && !/[\s"'<>]/.test(v)) return v;
  if (ASSET_PATH.test(v)) return v;
  return null;
}

/** TipTap's dragged columns: `min-width: 75px` on the table, `width: 120px` on a column. */
function safeWidth(raw: string): string | null {
  const kept = raw.split(";").flatMap((decl) => {
    const m = /^\s*(width|min-width)\s*:\s*(\d{1,4})px\s*$/i.exec(decl);
    return m ? [`${m[1]!.toLowerCase()}: ${m[2]}px`] : [];
  });
  return kept.length ? kept.join("; ") : null;
}

function safeStyle(raw: string): string | null {
  const kept: string[] = [];
  for (const decl of raw.split(";")) {
    const m = /^\s*(text-align|color|background-color)\s*:\s*([^;]+?)\s*$/i.exec(decl);
    if (!m) continue;
    const prop = m[1]!.toLowerCase();
    const value = m[2]!;
    if (prop === "text-align" && /^(left|right|center|justify)$/i.test(value)) kept.push(`text-align: ${value.toLowerCase()}`);
    if ((prop === "color" || prop === "background-color") && /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%]+\)|[a-z]{3,20})$/i.test(value)) kept.push(`${prop}: ${value}`);
  }
  return kept.length ? kept.join("; ") : null;
}

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function cleanAttrs(tag: string, src: string): string {
  const allowed = ATTRS[tag] ?? [];
  if (!allowed.length) return "";
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of src.matchAll(ATTR_RE)) {
    const name = m[1]!.toLowerCase();
    if (!allowed.includes(name) || seen.has(name)) continue;
    // Read as the browser would (entities decoded), checked, then escaped once on the way out.
    const value = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
    let clean: string | null = value;
    if (name === "href") clean = safeHref(value);
    else if (name === "src") clean = safeSrc(value);
    else if (name === "style") clean = tag === "table" || tag === "col" ? safeWidth(value) : safeStyle(value);
    else if (name === "colwidth") clean = /^\d{1,4}(,\d{1,4})*$/.test(value) ? value : null;
    else if (name === "class") clean = value.trim() === CLASSES[tag] ? CLASSES[tag]! : null;
    else if (name === "data-type") clean = value === "mention" ? value : null;
    else if (["width", "height", "colspan", "rowspan", "start"].includes(name)) clean = /^\d{1,4}$/.test(value.trim()) ? value.trim() : null;
    if (clean == null) continue;
    seen.add(name);
    out.push(`${name}="${escapeAttr(clean)}"`);
  }
  if (tag === "a" && seen.has("href")) out.push('rel="noopener noreferrer nofollow"', 'target="_blank"');
  return out.length ? ` ${out.join(" ")}` : "";
}

const TOKEN_RE = /<!--[\s\S]*?(?:-->|$)|<![^>]*>?|<\?[^>]*>?|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;

/** The HTML with only allowed tags and attributes; "" for nothing but whitespace. */
export function sanitizeRichText(input: string | null | undefined): string {
  const html = typeof input === "string" ? input : "";
  if (!html.trim()) return "";
  let out = "";
  let last = 0;
  let dropping: string | null = null;
  const open: string[] = [];

  for (const m of html.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    if (!dropping) out += escapeText(html.slice(last, at));
    last = at + m[0].length;
    const name = m[1]?.toLowerCase();
    if (!name) continue; // comment, doctype, processing instruction
    const closing = m[0].startsWith("</");

    if (dropping) {
      if (closing && name === dropping) dropping = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !m[0].endsWith("/>")) dropping = name;
      continue;
    }
    if (!ALLOWED.has(name)) continue;
    if (closing) {
      const i = open.lastIndexOf(name);
      if (i === -1) continue;
      // Close what was left open inside it, then it.
      while (open.length > i) out += `</${open.pop()}>`;
      continue;
    }
    if (name === "img" && !/\ssrc\s*=/i.test(m[2] ?? "")) continue;
    const attrs = cleanAttrs(name, m[2] ?? "");
    if (name === "img" && !attrs.includes('src="')) continue;
    out += `<${name}${attrs}>`;
    if (!VOID.has(name)) open.push(name);
  }
  if (!dropping) out += escapeText(html.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out.replace(/^(\s|<p><\/p>|<br>)+$/, "") ? out.trim() : "";
}
