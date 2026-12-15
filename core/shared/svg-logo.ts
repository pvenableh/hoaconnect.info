/**
 * An uploaded SVG logo, made safe to put inline (the landing header inlines it
 * so its paths can animate). An allowlist that never passes input through, as
 * in rich-text.ts: every tag and attribute in the output is one this file
 * wrote. No scripts, handlers, links, styles, outside files or HTML.
 *
 * "" when the file draws with something not on the list (an image, a filter, a
 * `<use>`, a stylesheet with more than class rules): the caller then shows the
 * file as an `<img>`, where nothing in it can run and it looks as designed.
 *
 * Class rules and `style` become plain attributes, and ids get a prefix, so a
 * logo can't restyle the page or stand in for one of its elements.
 *
 * Pure: no DOM.
 */
import { escapeText } from "./rich-text";

const MAX_LENGTH = 100_000;
const byLower = (names: string) => new Map(names.split(/\s+/).map((n) => [n.toLowerCase(), n]));

const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text"]);
const TAGS = byLower("svg g defs path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath mask");
/** Draw nothing, or are read here: dropped with everything inside them. */
const DROPPED = new Set(["script", "style", "title", "desc", "metadata"]);

/** Also allowed in `style` and in a class rule. */
const PAINT = byLower(
  "fill fill-opacity fill-rule clip-rule clip-path mask opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stop-color stop-opacity display visibility font-family font-size font-weight font-style letter-spacing text-anchor"
);
const GEOMETRY = byLower(
  "viewBox preserveAspectRatio width height x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy d points offset transform gradientUnits gradientTransform spreadMethod clipPathUnits maskUnits maskContentUnits"
);

const PLAIN_VALUE = /^[\w\s.,#%()+-]*$/;
const LOCAL_URL = /^url\(\s*["']?#([\w.-]+)["']?\s*\)$/i;
const ID = /^[\w.-]+$/;
const PREFIX = "logo-";

function safeValue(raw: string): string | null {
  const v = raw.trim();
  const local = LOCAL_URL.exec(v);
  if (local) return `url(#${PREFIX}${local[1]})`;
  return PLAIN_VALUE.test(v) && !/url/i.test(v) ? v : null;
}

/** `fill: red; stroke: none` as the attributes it stands for. */
function paints(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const decl of css.split(";")) {
    const at = decl.indexOf(":");
    const name = PAINT.get(decl.slice(0, at).trim().toLowerCase());
    const value = at > 0 && name ? safeValue(decl.slice(at + 1).replace(/!important/i, "")) : null;
    if (name && value) out.set(name, value);
  }
  return out;
}

/** The file's class rules; null when its stylesheet has any other kind. */
function classRules(svg: string): Map<string, Map<string, string>> | null {
  const rules = new Map<string, Map<string, string>>();
  for (const sheet of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = sheet[1]!.replace(/<!\[CDATA\[|\]\]>|<!--|-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    let rest = css;
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      rest = rest.replace(rule[0], "");
      for (const selector of rule[1]!.split(",")) {
        const name = /^\s*\.([\w-]+)\s*$/.exec(selector)?.[1];
        if (!name) return null;
        rules.set(name, new Map([...(rules.get(name) ?? []), ...paints(rule[2]!)]));
      }
    }
    if (rest.trim()) return null;
  }
  return rules;
}

const ATTR_RE = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function cleanAttrs(tag: string, src: string, rules: Map<string, Map<string, string>>): string {
  const out = new Map<string, string>();
  let classes = "";
  let style = "";
  for (const m of src.matchAll(ATTR_RE)) {
    const name = m[1]!.toLowerCase();
    const raw = m[2] ?? m[3] ?? "";
    if (name === "class") classes = raw;
    else if (name === "style") style = raw;
    else if (name === "id") {
      if (ID.test(raw)) out.set("id", PREFIX + raw);
    } else if (name === "href" || name === "xlink:href") {
      // One gradient built on another; nothing else here takes a link.
      if (tag.endsWith("Gradient") && raw[0] === "#" && ID.test(raw.slice(1))) out.set("href", `#${PREFIX}${raw.slice(1)}`);
    } else {
      const known = PAINT.get(name) ?? GEOMETRY.get(name);
      const value = known ? safeValue(raw) : null;
      if (known && value != null) out.set(known, value);
    }
  }
  // As the browser ranks them: an attribute, then a class, then `style`.
  for (const c of classes.split(/\s+/)) for (const [k, v] of rules.get(c) ?? []) out.set(k, v);
  for (const [k, v] of paints(style)) out.set(k, v);
  return [...out].map(([k, v]) => ` ${k}="${v}"`).join("");
}

const TOKEN_RE = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[!?][^>]*>?|<(\/?)([a-z][\w:.-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;

/** The logo's safe markup, or "" to show the file as an image instead. */
export function sanitizeSvgLogo(input: unknown): string {
  const svg = typeof input === "string" ? input : "";
  if (!svg || svg.length > MAX_LENGTH) return "";
  const rules = classRules(svg);
  if (!rules) return "";

  let out = "";
  let last = 0;
  let dropping: string | null = null;
  let draws = false;
  const open: string[] = [];

  for (const m of svg.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    const inText = open.at(-1) === "text" || open.at(-1) === "tspan";
    if (!dropping && inText) out += escapeText(svg.slice(last, at));
    last = at + m[0].length;
    const name = m[2]?.toLowerCase();
    if (!name) continue;
    const closing = m[1] === "/";
    if (dropping) {
      if (closing && name === dropping) dropping = null;
      continue;
    }
    const selfClosing = /\/\s*$/.test(m[3] ?? "");
    // An editor's own data (sodipodi:namedview) draws nothing either.
    if (DROPPED.has(name) || name.includes(":")) {
      if (!closing && !selfClosing) dropping = name;
      continue;
    }
    const tag = TAGS.get(name);
    if (!tag) return "";
    if (closing) {
      if (!open.includes(tag)) continue;
      while (open.length) {
        const top = open.pop()!;
        out += `</${top}>`;
        if (top === tag) break;
      }
      if (!open.length) break; // the logo is its first <svg>
      continue;
    }
    if (!open.length && tag !== "svg") return "";
    if (SHAPES.has(tag)) draws = true;
    out += `<${tag}${cleanAttrs(tag, m[3] ?? "", rules)}${selfClosing ? "/" : ""}>`;
    if (!selfClosing) open.push(tag);
    else if (!open.length) break;
  }
  while (open.length) out += `</${open.pop()}>`;
  return draws ? out : "";
}
