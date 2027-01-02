/**
 * The PURE matchers behind the `scripts/audit-*.ts` gates. No filesystem, no
 * git — a source string in, `{ line, text }[]` out — so
 * `tests/scripts/audit-matchers.test.ts` can table-test every rule (a hit, a
 * near miss, the allow marker) without touching the tree.
 *
 * Each matcher is RE-CENSUSED AGAINST THIS APP'S SPELLING. The round-2 lesson:
 * Earnest's hairline regex matched nothing here until it was rewritten for
 * `t-border`, and reported a clean repo. HOA Connect's idioms are the theme
 * classes (`t-bg-*`, `t-text-*`, `t-border`), the glass classes (`ios-card`,
 * `glass-*`) and the `type-*` scale — not shadcn's `bg-card` / `border-border`.
 */
import { blankComments, hasMarker, lineAt } from "./audit-kit";
import { ASSET_PRESETS } from "../../core/shared/asset-url";

export interface Hit {
  line: number;
  text: string;
  key?: string;
}

const trim = (s: string) => s.trim().slice(0, 110);

/** Run a per-line test over comment-blanked source, honouring an `allow-*` marker. */
function scanLines(
  src: string,
  kind: "vue" | "ts" | "css",
  marker: string | null,
  test: (line: string, i: number, lines: string[], raw: string[]) => Hit["key"] | boolean | null | undefined,
  lookback = 2,
): { hits: Hit[]; allowed: number } {
  const raw = src.split("\n");
  const lines = blankComments(src, kind).split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  lines.forEach((line, i) => {
    const r = test(line, i, lines, raw);
    if (!r) return;
    if (marker && hasMarker(raw, i, marker, lookback)) {
      allowed += 1;
      return;
    }
    hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key: typeof r === "string" ? r : undefined });
  });
  return { hits, allowed };
}

/** Everything between `<template>` and its matching close — i.e. not `<script>` / `<style>`. */
export function templateOnly(src: string): string {
  const out = src.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < out.length; i += 1) if (out[i] !== "\n") out[i] = " ";
  };
  for (const m of src.matchAll(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g)) blank(m.index!, m.index! + m[0].length);
  return out.join("");
}

/** The `<style>` blocks of an SFC as `{ body, startLine }` (1-based line of the first body line). */
export function styleBlocks(src: string): { body: string; startLine: number; scoped: boolean }[] {
  const out: { body: string; startLine: number; scoped: boolean }[] = [];
  for (const m of src.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) {
    const bodyStart = m.index! + m[0].indexOf(">") + 1;
    out.push({
      body: m[2] ?? "",
      startLine: src.slice(0, bodyStart).split("\n").length,
      scoped: /\bscoped\b/.test(m[1] ?? ""),
    });
  }
  return out;
}

/* ───────────────────────────── native-dialogs ───────────────────────────── */

/**
 * `confirm(` / `alert(` / `prompt(` — the browser's own dialogs.
 *
 * ⚠️ `useConfirm()` hands back a function that is ALSO called `confirm`
 * (`const { confirm } = useConfirm(); await confirm({ … })`), so a bare name
 * match is a false positive factory. What separates them is the argument: the
 * native one takes a STRING (literal, template or concatenation), ours takes
 * an options OBJECT. `window.`/`globalThis.` prefixed is always native.
 * Declarations (`function confirm(`, `confirm:`/`confirm(` as a method name
 * after `.`) are not calls.
 */
export const NATIVE_DIALOG_MARKER = "allow-native-dialog";
const NATIVE_QUALIFIED = /\b(?:window|globalThis|self)\.(confirm|alert|prompt)\s*\(\s*[^)\s]/;
const NATIVE_BARE = /(?<![\w$.])(confirm|alert|prompt)\s*\(\s*(["'`]|[A-Za-z_$][\w$]*\s*\+)/;

export function findNativeDialogs(src: string, kind: "vue" | "ts" = "vue") {
  return scanLines(src, kind, NATIVE_DIALOG_MARKER, (line) => {
    if (/\bfunction\s+(confirm|alert|prompt)\b/.test(line)) return false;
    return NATIVE_QUALIFIED.test(line) || NATIVE_BARE.test(line);
  });
}

/* ──────────────────────────── raw-date-inputs ──────────────────────────── */

export const RAW_DATE_MARKER = "allow-raw-date-input";
const RAW_DATE_STATIC = /(?<![\w-])type\s*=\s*["'](date|datetime-local|month|week)["']/;
const RAW_DATE_BOUND = /:type\s*=\s*"\s*'(date|datetime-local|month|week)'\s*"/;

export function findRawDateInputs(src: string) {
  return scanLines(src, "vue", RAW_DATE_MARKER, (line) => RAW_DATE_STATIC.test(line) || RAW_DATE_BOUND.test(line));
}

/* ───────────────────────────── color-literals ───────────────────────────── */

/**
 * Tailwind PALETTE classes (`text-gray-500`, `bg-emerald-600`) — the colour is
 * welded into the class and ignores the theme, so it never flips with dark mode
 * or the org accent. Semantic tokens (`t-text-*`, `text-destructive`,
 * `bg-success/15`) are what replace them.
 */
export const COLOR_LITERAL_MARKER = "allow-color-literal";
const RAMPS = [
  "gray", "grey", "slate", "zinc", "neutral", "stone", "red", "orange", "amber", "yellow", "lime", "green",
  "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose",
];
const PREFIXES = [
  "bg", "text", "border", "border-[xytblr]", "ring", "ring-offset", "outline", "fill", "stroke", "from", "via", "to",
  "divide", "placeholder", "decoration", "accent", "caret", "shadow",
];
const COLOR_LITERAL = new RegExp(
  `(?<![\\w-])(?:${PREFIXES.join("|")})-(?:${RAMPS.join("|")})-(?:50|100|200|300|400|500|600|700|800|900|950)(?![\\w-])`,
);
/** `bg-white` / `text-black` — pure white and black ignore the theme just as hard. */
const BW_LITERAL = /(?<![\w-])(?:bg|text|border|ring|fill|stroke)-(?:white|black)(?![\w-])/;

export function findColorLiterals(src: string, kind: "vue" | "ts" = "vue") {
  return scanLines(src, kind, COLOR_LITERAL_MARKER, (line) => {
    const m = COLOR_LITERAL.exec(line) ?? BW_LITERAL.exec(line);
    return m ? m[0] : null;
  });
}

/* ────────────────────────────── css-colors ─────────────────────────────── */

export const CSS_COLOR_MARKER = "allow-css-color";
const CSS_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\((?!\s*var\()/;
/** A custom-property DECLARATION is a token definition — that is where literals belong. */
const CUSTOM_PROPERTY_DECL = /^\s*--[\w-]+\s*:/;

export function findCssColors(body: string, startLine = 1) {
  const r = scanLines(body, "css", CSS_COLOR_MARKER, (line) => {
    if (CUSTOM_PROPERTY_DECL.test(line)) return false;
    // `url(#gradient)` / `&#39;`-style fragments: a `#` right after `(` or `&` is not a colour.
    const stripped = line.replace(/url\([^)]*\)/g, "").replace(/&#\w+;/g, "");
    return CSS_LITERAL.test(stripped);
  });
  return { allowed: r.allowed, hits: r.hits.map((h) => ({ ...h, line: h.line + startLine - 1 })) };
}

/* ──────────────────────────── dead-theme-classes ───────────────────────── */

export const THEME_FAMILIES = ["t", "glass", "ios", "type"];

/** Class tokens defined by a stylesheet: `.t-text-primary`, `@utility t-bg-subtle`. */
export function definedClasses(css: string): Set<string> {
  const out = new Set<string>();
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  const fam = THEME_FAMILIES.join("|");
  for (const m of clean.matchAll(new RegExp(`\\.((?:${fam})-[a-z][a-z0-9-]*)`, "g"))) out.add(m[1]!);
  for (const m of clean.matchAll(new RegExp(`@utility\\s+((?:${fam})-[a-z][a-z0-9-]*)`, "g"))) out.add(m[1]!);
  return out;
}

export const DEAD_CLASS_MARKER = "allow-dead-class";
const USED_CLASS = new RegExp(`(?<![\\w-./#\\[])(?:${THEME_FAMILIES.join("|")})-[a-z][a-z0-9-]*`, "g");

/**
 * Theme-family class tokens used inside a `class="…"` / `:class` / `class: '…'`
 * attribute-ish context, and not in `defined`. Restricting to attribute text is
 * what stops `t-1` in prose, a `type-` prefix in a route name, or a CSS
 * variable from being counted as a class.
 */
export function findDeadThemeClasses(
  src: string,
  defined: Set<string>,
  dynamicOk: (cls: string) => boolean = () => false,
  strict = false,
) {
  const raw = src.split("\n");
  // strict = a `.ts` file: its comments are `//` and `/* */`, with no <script> around them.
  const lines = blankComments(src, strict ? "ts" : "vue").split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  lines.forEach((line, i) => {
    if (!/class|ui\s*=|:ui|cn\(|clsx|tw`/i.test(line) && (strict || !/["'`][^"'`]*\b(?:t|glass|ios|type)-[a-z]/.test(line))) return;
    const seen = new Set<string>();
    for (const m of line.matchAll(USED_CLASS)) {
      const cls = m[0].replace(/-+$/, "");
      if (seen.has(cls)) continue;
      seen.add(cls);
      // Template-literal prefix `t-text-${x}` leaves a trailing dash — not a class.
      if (/\$\{/.test(line.slice(m.index! + m[0].length, m.index! + m[0].length + 2))) continue;
      // A whole string being COMPARED is a value, not a class:
      // `reason === 'ios-install'`, `'type-a' !== kind`, `case "t-x":`.
      const before = line.slice(0, m.index!);
      const after = line.slice(m.index! + m[0].length);
      if (/(?:[!=]==?|\bcase)\s*["'`]$/.test(before) && /^["'`]/.test(after)) continue;
      if (/["'`]$/.test(before) && /^["'`]\s*[!=]==?/.test(after)) continue;
      if (defined.has(cls) || dynamicOk(cls)) continue;
      if (hasMarker(raw, i, DEAD_CLASS_MARKER, 2)) {
        allowed += 1;
        continue;
      }
      hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key: cls });
    }
  });
  return { hits, allowed };
}

/* ──────────────────────────── unresolved-components ────────────────────── */

const HTML_TAGS = new Set(
  (
    "a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup " +
    "data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 " +
    "head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript " +
    "object ol optgroup option output p param picture pre progress q rp rt ruby s samp script section select slot small " +
    "source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var " +
    "video wbr svg path g circle rect line polyline polygon ellipse defs lineargradient radialgradient stop clippath mask " +
    "text tspan use symbol filter fegaussianblur feoffset feblend femerge femergenode fecolormatrix feflood fecomposite " +
    "pattern image foreignobject marker animate animatetransform desc " +
    "component transition transitiongroup keepalive teleport suspense"
  ).split(" "),
);

/** Nuxt / vue-router built-ins that are not in `components.d.ts` as plain names. */
const BUILTIN_COMPONENTS = new Set([
  "NuxtLink", "NuxtPage", "NuxtLayout", "NuxtLoadingIndicator", "NuxtErrorBoundary", "NuxtRouteAnnouncer",
  "NuxtImg", "NuxtPicture", "NuxtIsland", "ClientOnly", "DevOnly", "NuxtWelcome", "NuxtPwaManifest",
  "RouterLink", "RouterView", "Transition", "TransitionGroup", "KeepAlive", "Teleport", "Suspense", "Component",
  "NuxtTime", "NuxtAnnouncer", "NuxtClientFallback", "NuxtRouteAnnouncer", "ServerPlaceholder",
]);

export const UNRESOLVED_MARKER = "allow-unresolved-component";

const pascal = (tag: string) => tag.replace(/(^|-)([a-zA-Z0-9])/g, (_, __, c: string) => c.toUpperCase());

/** Component names declared by `components.d.ts` lines: `export const Foo: typeof import(...)`. */
export function parseComponentNames(dts: string): Set<string> {
  const out = new Set<string>();
  for (const m of dts.matchAll(/export const (\w+):/g)) {
    const name = m[1]!;
    out.add(name.startsWith("Lazy") ? name.slice(4) : name);
  }
  return out;
}

/** Names the SFC brings into scope itself (`import Foo from`, `import { Foo }`, `const Foo =`, `const [Foo] =`). */
function localNames(src: string): Set<string> {
  const out = new Set<string>();
  for (const m of src.matchAll(/import\s+(?:type\s+)?([\w$]+)(?:\s*,\s*\{([^}]*)\})?\s+from/g)) {
    out.add(m[1]!);
    for (const n of (m[2] ?? "").split(",")) out.add(n.trim().split(/\s+as\s+/).pop()!.trim());
  }
  for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from/g))
    for (const n of m[1]!.split(",")) out.add(n.trim().split(/\s+as\s+/).pop()!.trim());
  for (const m of src.matchAll(/\b(?:const|let|var|function)\s+([A-Z][\w$]*)\b/g)) out.add(m[1]!);
  // Destructured: `const [DefineX, ReuseX] = createReusableTemplate()` (the stock
  // shadcn-vue Calendar does this), `const { Foo } = …`.
  for (const m of src.matchAll(/\b(?:const|let|var)\s*[[{]([^\]}]*)[\]}]\s*=/g))
    for (const n of m[1]!.split(",")) {
      const name = n.trim().split(":").pop()!.trim();
      if (/^[A-Z][\w$]*$/.test(name)) out.add(name);
    }
  return out;
}

export function findUnresolvedComponents(src: string, known: Set<string>) {
  // Blank quoted ATTRIBUTE values: `placeholder="<mj-body>…"` is text, not markup.
  const tpl = blankComments(templateOnly(src), "vue").replace(/(\s[:@#\w.-]+\s*=\s*)"[^"]*"/g, (m, a: string) =>
    a + '"' + m.slice(a.length + 1, -1).replace(/[^\n]/g, " ") + '"',
  );
  const local = localNames(src);
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  tpl.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(/<([A-Za-z][\w.-]*)(?=[\s/>]|$)/g)) {
      const tag = m[1]!;
      if (tag.includes(".")) continue; // `<motion.div>`-style namespaced
      const isPascal = /^[A-Z]/.test(tag);
      if (!isPascal && !tag.includes("-")) {
        if (HTML_TAGS.has(tag.toLowerCase())) continue;
        continue; // single lowercase word that isn't html: custom element — not our concern
      }
      if (!isPascal && /^(svg|math)-/.test(tag)) continue;
      const name = pascal(tag);
      if (known.has(name) || BUILTIN_COMPONENTS.has(name) || local.has(name) || local.has(tag)) continue;
      if (HTML_TAGS.has(tag.toLowerCase())) continue;
      if (hasMarker(raw, i, UNRESOLVED_MARKER, 2)) {
        allowed += 1;
        continue;
      }
      hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key: name });
    }
  });
  return { hits, allowed };
}

/* ───────────────────────────── heading-labels ──────────────────────────── */

/**
 * A `<hN>` dressed as a micro label — uppercase + tracking at caption size.
 * Headings are for the document outline; a label is a `<p>` / `<span>` with
 * `type-label` / `type-eyebrow`. Screen readers announce the heading, so a
 * decorative label inflates the outline.
 */
export const HEADING_LABEL_MARKER = "allow-heading-label";
const HEADING_TAG = /<(h[1-6])\b([^>]*)>/g;
const LABEL_SIZE = /(?<![\w-])(?:text-\[(?:9|10|11|12)px\]|text-xs)(?![\w-])|(?<![\w-])type-(?:label|caption|eyebrow|overline)(?![\w-])/;
const LABEL_STYLE = /(?<![\w-])uppercase(?![\w-])|(?<![\w-])tracking-(?:wide|wider|widest)(?![\w-])|\[letter-spacing:/;

export function findHeadingLabels(src: string) {
  const tpl = templateOnly(src);
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  for (const m of tpl.matchAll(HEADING_TAG)) {
    const attrs = m[2] ?? "";
    const cls = /(?:^|\s):?class\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? "";
    if (!cls) continue;
    // A real label needs BOTH the casing/tracking AND the caption size.
    if (!(LABEL_STYLE.test(cls) && LABEL_SIZE.test(cls))) continue;
    const line = tpl.slice(0, m.index).split("\n").length;
    if (hasMarker(raw, line - 1, HEADING_LABEL_MARKER, 2)) {
      allowed += 1;
      continue;
    }
    hits.push({ line, text: trim(raw[line - 1] ?? ""), key: m[1] });
  }
  return { hits, allowed };
}

/* ─────────────────────────────── raw-buttons ───────────────────────────── */

/**
 * A bare `<button>` — outside the shared button tiers (`ui/button`, `ActionButton`
 * …). The tiers carry the focus ring, the press state, the haptic and the
 * disabled treatment; a raw one has to re-do all of it and usually doesn't.
 */
export const RAW_BUTTON_MARKER = "allow-raw-button";
export function findRawButtons(src: string) {
  const tpl = templateOnly(src);
  const raw = src.split("\n");
  const lines = blankComments(tpl, "vue").split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  lines.forEach((line, i) => {
    if (!/<button(?=[\s>]|$)/.test(line)) return;
    if (hasMarker(raw, i, RAW_BUTTON_MARKER, 2)) {
      allowed += 1;
      return;
    }
    hits.push({ line: i + 1, text: trim(raw[i] ?? "") });
  });
  return { hits, allowed };
}

/* ─────────────────────────────── type-scale ────────────────────────────── */

/**
 * Raw pixel typography. The scale is `type-*` (and Tailwind's `text-xs…`).
 * `text-[13px]` / `leading-[15px]` / `font-size: 13px` are one-offs that drift.
 */
export const TYPE_SCALE_MARKER = "allow-type-px";
const TEMPLATE_PX = /(?<![\w-])(?:text|leading)-\[\d+(?:\.\d+)?px\]/g;
const FONT_SIZE_DECL = /(?<![\w-])font-size\s*:(?!\s*var\()/;

export function findRawTypeSizes(src: string) {
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  const tpl = blankComments(templateOnly(src), "vue").split("\n");
  tpl.forEach((line, i) => {
    const m = line.match(TEMPLATE_PX);
    if (!m) return;
    if (hasMarker(raw, i, TYPE_SCALE_MARKER, 2)) {
      allowed += m.length;
      return;
    }
    for (const x of m) hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key: x });
  });
  for (const b of styleBlocks(src)) {
    blankComments(b.body, "css")
      .split("\n")
      .forEach((line, j) => {
        if (!FONT_SIZE_DECL.test(line)) return;
        const at = b.startLine - 1 + j;
        // The `.type-*` classes themselves define the scale in a stylesheet, but a
        // `<style>` block that does so is rare; a tagged one is the exemption.
        if (hasMarker(raw, at, TYPE_SCALE_MARKER, 3)) {
          allowed += 1;
          return;
        }
        hits.push({ line: at + 1, text: trim(raw[at] ?? ""), key: "font-size" });
      });
  }
  return { hits, allowed };
}

/* ─────────────────────────────── empty-states ──────────────────────────── */

/**
 * Bare "No X yet" copy outside `App/EmptyState`. EmptyState carries the icon,
 * the one-line reason and the call to action; a naked `<p>No requests yet</p>`
 * is a dead end.
 *
 * Search/filter outcomes ("No results", "No matches") are NOT empty states —
 * they are about a query, not an empty collection.
 */
export const EMPTY_STATE_MARKER = "allow-bare-empty";
const BLANK_COPY = /\bNo [A-Za-z][A-Za-z' -]{2,34} (?:yet|found|available|on file|to show|to display)\b/;
const NO_MATCH = /^No (?:results|matches|matching)\b/;
const EMPTY_STATE_TAG = /<(?:AppEmptyState|EmptyState|AppsEmptyState)\b/g;

/** Line ranges covered by an `<EmptyState …>…</EmptyState>` or its self-closing form. */
function emptyStateLines(tpl: string): Set<number> {
  const covered = new Set<number>();
  for (const m of tpl.matchAll(EMPTY_STATE_TAG)) {
    const start = tpl.slice(0, m.index).split("\n").length - 1;
    const rest = tpl.slice(m.index);
    const closeTag = /<\/(?:AppEmptyState|EmptyState|AppsEmptyState)>/.exec(rest);
    const selfClose = /\/>/.exec(rest);
    const endOff = closeTag && (!selfClose || closeTag.index < selfClose.index + 400) ? closeTag.index + closeTag[0].length : (selfClose?.index ?? 0) + 2;
    const end = start + rest.slice(0, endOff).split("\n").length - 1;
    for (let l = start; l <= end; l += 1) covered.add(l);
  }
  return covered;
}

export function findBareEmptyStates(src: string) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const covered = emptyStateLines(tpl);
  const hits: Hit[] = [];
  let allowed = 0;
  tpl.split("\n").forEach((line, i) => {
    if (covered.has(i)) return;
    const m = BLANK_COPY.exec(line);
    if (!m) return;
    if (NO_MATCH.test(m[0])) return;
    // `empty-title="No members yet"` is a PROP of a component that owns its empty state (a chart).
    if (/(?:empty|fallback)-[a-z]+\s*=\s*["'][^"']*$/.test(line.slice(0, m.index! + m[0].length))) return;
    if (hasMarker(raw, i, EMPTY_STATE_MARKER, 2)) {
      allowed += 1;
      return;
    }
    hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key: m[0] });
  });
  return { hits, allowed };
}

/* ─────────────────────────────── vue-global ────────────────────────────── */

/**
 * `:global(.dark) .child` inside `<style scoped>` — Vue's compiler keeps only
 * what's INSIDE `:global(…)` and silently drops the rest, so the rule matches
 * `.dark` everywhere instead of `.dark .child`. Wrap the whole selector:
 * `:global(.dark .child)`.
 */
const BAD_GLOBAL = /:global\([^)]*\)\s*(?![\s]*[,{])\S/;
export function findBrokenGlobals(src: string) {
  const hits: Hit[] = [];
  for (const b of styleBlocks(src)) {
    blankComments(b.body, "css")
      .split("\n")
      .forEach((line, j) => {
        if (!line.includes(":global(")) return;
        // `:global(.a) { … }` and `:global(.a), …` are fine; a compound after it is not.
        if (BAD_GLOBAL.test(line.replace(/\{.*$/, "{"))) {
          const at = b.startLine - 1 + j;
          hits.push({ line: at + 1, text: trim(src.split("\n")[at] ?? "") });
        }
      });
  }
  return { hits, allowed: 0 };
}

/* ───────────────────────────── detached-promises ───────────────────────── */

/**
 * Work started in a request handler and not awaited. On Vercel the function is
 * frozen the moment the response is sent, so a `void notify(…)` or a floating
 * `.catch()` silently never finishes — the "notification that never arrived"
 * class of bug.
 *
 * Flags: `void <call>` (not `void 0`), `.then(` / `.catch(` chains that start a
 * statement without `await`/`return`, and a bare `waitUntil(`.
 * Tag a genuinely intentional fire-and-forget `allow-detached-promise: <why>`.
 */
export const DETACHED_MARKER = "allow-detached-promise";
const VOID_CALL = /(?:^|[^\w.$])void\s+(?!0\b)[A-Za-z_$(]/;
const WAIT_UNTIL = /(?:^|[^\w.$])(?:event\.)?waitUntil\s*\(/;
const FLOATING_CHAIN = /^(?!\s*(?:await|return|const|let|var|throw|yield)\b|\s*[)]|\s*\.\.\.)\s*[\w$.]+\(.*\)\s*\.(?:then|catch)\s*\(/;

export function findDetachedPromises(src: string) {
  return scanLines(src, "ts", DETACHED_MARKER, (line) => {
    if (/^\s*(\/\/|\*)/.test(line)) return false;
    // `rows.map(x => f(x).catch(…))` is collected by an `await Promise.all(…)` around it.
    const collected = /\.map\(|Promise\.(?:all|allSettled|race)/.test(line);
    return VOID_CALL.test(line) || WAIT_UNTIL.test(line) || (!collected && FLOATING_CHAIN.test(line));
  });
}

/* ──────────────────────────────── nested boxes ─────────────────────────── */

/**
 * Card-in-card detection for the overlay-boxes and settings-boxes audits.
 * A "box" is anything that paints its own surface: `ios-card`, `glass-edge`,
 * a `<Card>` (or `<AppCard>`, the project's wrapper of it, Session 18), a
 * tinted `bg-muted … rounded-xl p-4`, or a hand-bordered one.
 * Inside an overlay (sheet, modal, slide-over) the overlay IS the card, and on
 * a settings tab the page is — a second box is a card in a card.
 */
export const NESTED_BOX_MARKER = "allow-nested-box";
export interface BoxHit extends Hit {
  kind: "ios-card" | "Card" | "glass-edge" | "tinted" | "bordered";
}

const IOS_CARD = /(?<![\w-])ios-card(?![\w-])/;
const THING = /(?<![\w-])ios-card--thing(?![\w-])/;
const CARD_TAG = /<(?:App)?Card\b/;
const GLASS_EDGE = /(?<![\w-])glass-edge(?![\w-])/;
const TINT = /(?<![:\w-])(?:bg-(?:muted|secondary|accent)(?![\w-]*-foreground)|t-bg-(?:subtle|secondary|tertiary))(?![\w-])/;
const FULL_BORDER = /(?<![:\w-])border(?![\w-])/;
const BOXY_RADIUS = /(?<![:\w-])rounded-(sm|md|lg|xl|2xl|3xl|\[[\d.]+(px|rem)\])/;
const PADDING = /(?<![:\w-])p[xy]?-(\d|\[)/;
const PILL = /(?<![:\w-])rounded-full\b/;
const CHIP_SIZED = /(?<![:\w-])(h-[3-7]|p-1|p-1\.5|px-1|px-1\.5|px-2)(?![\w.-])/;
const FLOATING_BOX = /\bbg-popover\b|(?<![:\w-])(absolute|fixed)(?![\w-])/;
const FUNCTIONAL_BORDER = /(hover|focus|focus-within|active|group-hover|data-\[[^\]]+\]):border-/;
const TAG_CONTROL = /<(input|textarea|select|button)\b/;
const FORM_FIELD = /\b(resize-none|placeholder:|focus:ring-|focus-within:|caret-)/;

function ownerIsControl(raw: string[], i: number): boolean {
  for (let back = 0; back <= 10; back += 1) {
    const line = raw[i - back];
    if (line === undefined) return false;
    if (TAG_CONTROL.test(line)) return true;
    if (/<[a-zA-Z][a-zA-Z0-9-]*/.test(line)) return false;
  }
  return false;
}

export function findBoxes(src: string, region?: Set<number>): { findings: BoxHit[]; things: number } {
  const raw = src.split("\n");
  const lines = blankComments(templateOnly(src), "vue").split("\n");
  const findings: BoxHit[] = [];
  let things = 0;
  lines.forEach((line, i) => {
    if (region && !region.has(i)) return;
    let kind: BoxHit["kind"] | null = null;
    if (IOS_CARD.test(line)) kind = "ios-card";
    else if (CARD_TAG.test(line)) kind = "Card";
    else if (GLASS_EDGE.test(line)) kind = "glass-edge";
    else if (TINT.test(line) && BOXY_RADIUS.test(line) && PADDING.test(line)) kind = "tinted";
    else if (FULL_BORDER.test(line) && BOXY_RADIUS.test(line) && PADDING.test(line)) kind = "bordered";
    if (!kind) return;
    if (THING.test(line) || hasMarker(raw, i, NESTED_BOX_MARKER, 6)) return void (things += 1);
    if (kind !== "Card" && ownerIsControl(raw, i)) return;
    if (FLOATING_BOX.test(line) || FORM_FIELD.test(line)) return;
    if (kind !== "ios-card" && kind !== "Card") {
      if (PILL.test(line) || CHIP_SIZED.test(line)) return;
      if (kind === "bordered" && FUNCTIONAL_BORDER.test(line)) return;
    }
    findings.push({ line: i + 1, kind, text: trim(raw[i] ?? "") });
  });
  return { findings, things };
}

/** Overlay primitives — a box inside one of these is a card in an overlay.
 *  `AppDialogContent` / `AppSheetContent` are the project's wrappers of the stock
 *  parts (docs/shadcn-census.md); the app uses them, `ui/` the stock ones. */
const OVERLAY_TAG =
  /<(SheetContent|DialogContent|AlertDialogContent|AppDialogContent|AppSheetContent|AppSlideOver|AppSlideOverShell|AppBottomSheet|AppDrawer|Drawer|DrawerContent)(?![\w-])/;

/** The template lines inside an overlay primitive's element (indent-matched). */
export function overlayRegion(src: string): Set<number> {
  const lines = blankComments(templateOnly(src), "vue").split("\n");
  const region = new Set<number>();
  const indent = (s: string) => (s.match(/^\s*/)?.[0] ?? "").length;
  lines.forEach((line, i) => {
    if (!OVERLAY_TAG.test(line)) return;
    const ind = indent(line);
    let end = lines.length - 1;
    for (let k = i + 1; k < lines.length; k += 1) {
      if (!lines[k]!.trim() || indent(lines[k]!) > ind) continue;
      end = /^\s*<\//.test(lines[k]!) ? k : k - 1;
      break;
    }
    for (let k = i; k <= end; k += 1) region.add(k);
  });
  return region;
}

/* ──────────────────────── resource grammar (plan §2.3) ───────────────────── */

/**
 * page-h1 — a raw `<h1>` in a page. A page's title is `AppPageHeader`: in the
 * workspace it registers with the shell header, so the title is the same size
 * and place on every page and hands itself to the Nav on scroll. A hand-rolled
 * `<h1>` sits inline at whatever size its page chose.
 */
export const PAGE_H1_MARKER = "allow-page-h1";
export function findPageH1s(src: string) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  tpl.split("\n").forEach((line, i) => {
    const n = (line.match(/<h1(?=[\s>/]|$)/g) ?? []).length;
    for (let k = 0; k < n; k += 1) {
      if (hasMarker(raw, i, PAGE_H1_MARKER, 2)) {
        allowed += 1;
        continue;
      }
      hits.push({ line: i + 1, text: trim(raw[i] ?? "") });
    }
  });
  return { hits, allowed };
}

/**
 * page-title — a page on a registry route must title itself with its entry's
 * label (plan-operate-first-ux §3.3: "one name per destination"). The route is
 * read from the file (`routeOfPageFile`); the labels come from the registry
 * (`NAV_ENTRIES`) in the audit script, so this matcher stays pure.
 *
 * Checked: a static `title="…"` on the page's `<AppPageHeader>`. A bound title
 * (`:title="t(…)"`) or a raw `<h1>` has no static text here and is not counted
 * (the page-h1 ratchet already covers the raw `<h1>`). A title that is in
 * `labels` passes; any other is a hit.
 */
export const PAGE_TITLE_MARKER = "allow-page-title";

/**
 * `app/pages/[slug]/admin/payments.vue` → `/admin/payments`; `[slug]/index.vue`
 * → `/`. A dynamic segment (`[id]`) is not a registry path, so it gives null.
 */
export function routeOfPageFile(file: string): string | null {
  const m = /^app\/pages\/(.+)\.vue$/.exec(file);
  if (!m) return null;
  let segs = m[1]!.split("/");
  if (segs[0] === "[slug]") segs = segs.slice(1);
  if (segs[segs.length - 1] === "index") segs = segs.slice(0, -1);
  if (segs.some((s) => s.startsWith("["))) return null;
  return "/" + segs.join("/");
}

export function findPageTitleMismatches(src: string, labels: readonly string[]) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  let checked = 0;
  const OPEN = /<AppPageHeader\b([^>]*)>/g;
  for (const m of tpl.matchAll(OPEN)) {
    const title = /(?<![:\w-])title="([^"]*)"/.exec(m[1]!);
    if (!title) continue;
    checked += 1;
    if (labels.includes(title[1]!)) continue;
    const line = lineAt(tpl, m.index!);
    const marked = [0, 1, 2].some((back) =>
      // A reason is required: `allow-page-title: -->` on its own does not count.
      new RegExp(`(//|<!--|/\\*|\\*|#).*?${PAGE_TITLE_MARKER}:[ \\t]*(?!-->|\\*/)\\S`).test(raw[line - 1 - back] ?? ""),
    );
    if (marked) {
      allowed += 1;
      continue;
    }
    hits.push({ line, text: trim(`title="${title[1]}" — expected one of: ${labels.join(" | ")}`) });
  }
  return { hits, allowed, checked };
}

/**
 * form-dialogs — a raw `<Dialog>` holding a form. A record's form is one
 * component in `AppBottomSheet` (a sheet on phones, a centred dialog on
 * desktop), and edit opens the same form filled in. A hand-built Dialog form is
 * a second, phone-hostile copy of that. `AlertDialog` and the Dialog parts
 * (`DialogContent`…) are not matched; a Dialog with no form control is not
 * counted (a viewer, a picker of cards).
 */
export const FORM_DIALOG_MARKER = "allow-form-dialog";
const DIALOG_OPEN = /<Dialog(?=[\s>/]|$)/g;
const FORM_CONTROL =
  /<(?:form|input|textarea|select|Input|AppInput|Textarea|AppTextarea|Select|DateInput|DateTimeInput|Switch|Checkbox|RadioGroup)(?=[\s>/]|$)/;
/**
 * `children`, when given, returns the templates of the child components a
 * Dialog's body reaches (scripts/lib/vue-components.ts `reachedTemplates`), so
 * a Dialog whose form lives in a child (`<DocumentsBatchDocumentUpload>`) is
 * found too, named by the component that holds the form (plan session 18).
 */
export function findFormDialogs(
  src: string,
  children?: (body: string) => { where: string; tpl: string }[],
) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  for (const m of tpl.matchAll(DIALOG_OPEN)) {
    const start = m.index!;
    const tagEnd = tpl.indexOf(">", start);
    if (tagEnd !== -1 && tpl[tagEnd - 1] === "/") continue; // <Dialog … /> has no body
    const close = tpl.indexOf("</Dialog>", start);
    const body = tpl.slice(start, close === -1 ? undefined : close);
    let via = "";
    if (!FORM_CONTROL.test(body)) {
      const child = children?.(body).find((c) => c.where && FORM_CONTROL.test(blankComments(c.tpl, "vue")));
      if (!child) continue;
      via = ` (form in ${child.where})`;
    }
    const line = tpl.slice(0, start).split("\n").length;
    if (hasMarker(raw, line - 1, FORM_DIALOG_MARKER, 2)) {
      allowed += 1;
      continue;
    }
    hits.push({ line, text: trim(raw[line - 1] ?? "") + via });
  }
  return { hits, allowed };
}

/**
 * filter-pills — the `filter-pill` class. An index has ONE segmented status
 * filter (`AppSegmentedControl`); any further filter is a `Select`. Rows of
 * pills grew one per page and each read differently. Counted once per element:
 * the `filter-pill--active` modifier is the same pill.
 */
export const FILTER_PILL_MARKER = "allow-filter-pill";
export function findFilterPills(src: string) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  tpl.split("\n").forEach((line, i) => {
    const n = (line.match(/(?<![\w-])filter-pill(?![\w-])/g) ?? []).length;
    for (let k = 0; k < n; k += 1) {
      if (hasMarker(raw, i, FILTER_PILL_MARKER, 2)) {
        allowed += 1;
        continue;
      }
      hits.push({ line: i + 1, text: trim(raw[i] ?? "") });
    }
  });
  return { hits, allowed };
}

/**
 * hydration-pending — a `server: false` data call whose loading flag the
 * template reads. On the server the call never runs: its `status` is "idle"
 * and `pending` is false, so the server renders the empty/loaded branch. The
 * client's first render has `pending` true and renders the skeleton. Hydration
 * mismatches, Vue keeps a detached node, and the data, once it arrives, is
 * patched into it: the page stays blank (found 2026-11-26 on
 * /manage/inquiries, 12f80ce4). Read `status` and count "idle" as loading:
 *   const pending = computed(() => status.value === "idle" || status.value === "pending");
 *
 * Flags, per `server: false` call of useAsyncData / useFetch (and their Lazy
 * forms) destructured as `const { … } = …`:
 *   • its `pending` (or `pending: alias`) used in the template, directly or
 *     through a `computed` that reads it without mentioning "idle";
 *   • its `status` compared to "pending" in the template on a line without "idle".
 * Guarded (not flagged): an expression that also reads "idle", or the call's
 * `!data` — "no data yet" is true on the server and the first client render alike.
 */
export const HYDRATION_PENDING_MARKER = "allow-hydration-pending";
const DATA_CALL = /\b(?:useAsyncData|useFetch|useLazyAsyncData|useLazyFetch)\s*(?:<[^()]*?>)?\s*\(/g;

function closingParen(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === "(") depth += 1;
    else if (c === ")" && --depth === 0) return i;
  }
  return src.length;
}

/** `{ data: rows, pending, status: st }` → { pending: "pending", status: "st" }. */
function destructured(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of body.split(",")) {
    const m = part.trim().match(/^(\w+)\s*(?::\s*(\w+))?/);
    if (m) out[m[1]!] = m[2] ?? m[1]!;
  }
  return out;
}

const word = (name: string) => new RegExp(`(?<![\\w$.])${name}(?![\\w$])`);

export function findHydrationPending(src: string) {
  const clean = blankComments(src, "vue");
  const script = [...clean.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).join("\n");
  const tpl = templateOnly(clean);
  const raw = src.split("\n");
  const tplLines = tpl.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;

  const flag = (line: number) => {
    if (hasMarker(raw, line - 1, HYDRATION_PENDING_MARKER, 2)) allowed += 1;
    else hits.push({ line, text: trim(raw[line - 1] ?? "") });
  };

  for (const m of script.matchAll(DATA_CALL)) {
    const open = m.index! + m[0].length - 1;
    const call = script.slice(m.index!, closingParen(script, open) + 1);
    if (!/\bserver\s*:\s*false\b/.test(call)) continue;
    const before = script.slice(Math.max(0, m.index! - 400), m.index!);
    const d = before.match(/const\s*\{([^}]*)\}\s*=\s*(?:await\s*)?$/);
    if (!d) continue;
    const names = destructured(d[1]!);
    const guard = names.data
      ? new RegExp(`idle|!\\s*${names.data}(?![\\w$])`)
      : /idle/;

    const loadingNames = new Set<string>();
    if (names.pending) {
      loadingNames.add(names.pending);
      // One level of derivation: `const loading = computed(() => pending.value || …)`.
      const reads = new RegExp(`(?<![\\w$.])${names.pending}\\.value`);
      for (const c of script.matchAll(/const\s+(\w+)\s*=\s*computed\(([\s\S]*?)\);?\n/g)) {
        if (reads.test(c[2]!) && !guard.test(c[2]!)) loadingNames.add(c[1]!);
      }
    }
    let flagged = false;
    for (const name of loadingNames) {
      const re = word(name);
      const i = tplLines.findIndex((l) => re.test(l) && !guard.test(l));
      if (i !== -1) {
        flag(i + 1);
        flagged = true;
        break;
      }
    }
    if (flagged || !names.status) continue;
    const statusPending = new RegExp(`(?<![\\w$.])${names.status}\\s*[!=]==?\\s*["']pending["']`);
    const i = tplLines.findIndex((l) => statusPending.test(l) && !guard.test(l));
    if (i !== -1) flag(i + 1);
  }
  return { hits, allowed };
}

/**
 * card-anatomy — a card built from parts instead of a pattern (plan-operate-first-ux
 * §3.5). Counts, in a page or component template:
 *   - each shadcn `<CardHeader>` / `<CardFooter>` (the patterns — Record tile,
 *     Grouped list, Summary strip, Callout — do not use them), and
 *   - each `<CardFooter>` holding two or more buttons (a button stack).
 * A RATCHET: the count only goes down. `AppCard` itself is fine; the parts inside
 * it are what this finds. Tag a deliberate one `allow-card-anatomy: <why>`.
 */
export const CARD_ANATOMY_MARKER = "allow-card-anatomy";
export function findCardAnatomy(src: string) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  const lineOf = (index: number) => tpl.slice(0, index).split("\n").length - 1;
  const add = (index: number, key: string) => {
    const i = lineOf(index);
    if (hasMarker(raw, i, CARD_ANATOMY_MARKER, 2)) {
      allowed += 1;
      return;
    }
    hits.push({ line: i + 1, text: trim(raw[i] ?? ""), key });
  };
  for (const m of tpl.matchAll(/<Card(?:Header|Footer)(?=[\s>/])/g)) add(m.index!, "card-part");
  for (const m of tpl.matchAll(/<CardFooter(?=[\s>/])[^>]*>([\s\S]*?)<\/CardFooter>/g)) {
    const buttons = (m[1]!.match(/<(?:App)?Button(?=[\s>/])|<button(?=[\s>/])/g) ?? []).length;
    if (buttons >= 2) add(m.index!, "footer-buttons");
  }
  return { hits, allowed };
}

/* ───────────────────────────── hover-reveal ─────────────────────────────── */

/**
 * hover-reveal — a `:hover` rule that shows hidden content, outside
 * `@media (hover: hover)`. iOS Safari spends the first tap on showing what a
 * hover revealed, so a link takes two taps (the dock's tooltip, fixed in
 * 334841b5). A phone, and an iPad with a trackpad attached, reports
 * `any-hover: hover` but `hover: none`, so `any-hover` / `any-pointer` never
 * guard this: they are flagged wherever they appear in CSS.
 *
 * A reveal is, in a rule whose selector has `:hover` (not inside `:not()`):
 *   - `opacity` other than 0, `visibility: visible` or a `display` other than
 *     none (a self-hover `opacity` counts only at 1: a dim to 0.8 hides nothing);
 *   - on a descendant, sibling or pseudo-element of the hovered element, a
 *     `transform`/`translate`/`scale` at rest (`none`, `translate(0)`, `scale(1)`):
 *     the element arriving from where it was parked.
 * `@media (hover: hover)` anywhere up the chain (with or without `and (pointer: fine)`)
 * makes a rule safe. Tailwind's `hover:` variant already emits that media query.
 * Tag a deliberate exception `allow-hover-reveal: <why>` (a reason is required).
 */
export const HOVER_REVEAL_MARKER = "allow-hover-reveal";
const HOVER_MEDIA = /\(\s*hover\s*:\s*hover\s*\)/;
const AT_REST = /^(?:none|translate(?:[XYZ]|3d)?\(\s*0[a-z%]*(?:\s*,\s*0[a-z%]*)*\s*\)|scale(?:3d)?\(\s*1(?:\s*,\s*1)*\s*\)|0(?:px)?(?:\s+0(?:px)?)?)$/i;

function selectorParts(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of prelude) {
    if (c === "(" || c === "[") depth += 1;
    else if (c === ")" || c === "]") depth -= 1;
    if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The reveal a selector with `:hover` plus these declarations makes, or null. */
function hoverReveal(selector: string, decls: [string, string][]): string | null {
  const sel = selector.replace(/:not\([^)]*\)/g, "");
  const at = sel.lastIndexOf(":hover");
  if (at < 0) return null;
  const tail = sel.slice(at + ":hover".length).replace(/\([^)]*\)/g, "");
  const other = /^[\s>+~]/.test(tail) || tail.includes("::");
  for (const [prop, rawValue] of decls) {
    const v = rawValue.replace(/\s*!important\s*$/, "").trim().toLowerCase();
    if (prop === "opacity") {
      const n = parseFloat(v);
      if (v.startsWith("var(") || (!Number.isNaN(n) && n !== 0 && (other || n >= 1))) return `opacity: ${v}`;
    } else if (prop === "visibility" && v === "visible") return "visibility: visible";
    else if (prop === "display" && v !== "none") return `display: ${v}`;
    else if (other && (prop === "transform" || prop === "translate" || prop === "scale") && AT_REST.test(v)) return `${prop}: ${v}`;
  }
  return null;
}

export function findHoverReveals(body: string, startLine = 1, rawFile?: string[]) {
  const clean = blankComments(body, "css");
  const raw = rawFile ?? body.split("\n");
  const offset = rawFile ? startLine - 1 : 0;
  const hits: Hit[] = [];
  let allowed = 0;

  interface Block {
    prelude: string;
    line: number;
    safe: boolean;
    selectors: string[];
    decls: [string, string][];
  }
  const stack: Block[] = [];
  let buf = "";
  let line = 1;
  let bufLine = 1;

  const report = (b: Block, what: string) => {
    const rawIdx = b.line - 1 + offset;
    const marked = [0, 1, 2, 3].some((back) =>
      // A reason is required: `allow-hover-reveal: */` on its own does not count.
      new RegExp(`(//|<!--|/\\*|\\*|#).*?${HOVER_REVEAL_MARKER}:[ \\t]*(?!-->|\\*/)\\S`).test(raw[rawIdx - back] ?? ""),
    );
    if (marked) {
      allowed += 1;
      return;
    }
    hits.push({ line: b.line + startLine - 1, text: trim(`${b.prelude.replace(/\s+/g, " ")} — ${what}`), key: what });
  };

  const flushDecl = () => {
    const top = stack[stack.length - 1];
    const text = buf.trim();
    buf = "";
    if (!top || !text) return;
    const colon = text.indexOf(":");
    if (colon > 0) top.decls.push([text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1)]);
  };

  for (const c of clean) {
    if (buf.trim() === "") bufLine = line;
    if (c === "\n") line += 1;
    if (c === "{") {
      const prelude = buf.trim();
      buf = "";
      const parent = stack[stack.length - 1];
      const isAt = prelude.startsWith("@");
      let selectors: string[];
      if (!isAt) {
        const mine = selectorParts(prelude);
        const parents = parent && !parent.prelude.startsWith("@") ? parent.selectors : parent?.selectors ?? [];
        selectors = parents.length
          ? parents.flatMap((p) => mine.map((m) => (m.includes("&") ? m.replace(/&/g, p) : `${p} ${m}`)))
          : mine;
      } else selectors = parent?.selectors ?? [];
      const safe = (parent?.safe ?? false) || (isAt && /^@media\b/.test(prelude) && HOVER_MEDIA.test(prelude));
      const b: Block = { prelude, line: bufLine, safe, selectors, decls: [] };
      if (isAt && /^@media\b/.test(prelude) && /any-(?:hover|pointer)/.test(prelude)) {
        report(b, "any-hover/any-pointer: use (hover: hover) and (pointer: fine)");
      }
      stack.push(b);
    } else if (c === ";") flushDecl();
    else if (c === "}") {
      flushDecl();
      const b = stack.pop();
      if (b && !b.prelude.startsWith("@") && !b.safe && b.decls.length) {
        for (const s of b.selectors) {
          const what = hoverReveal(s, b.decls);
          if (what) {
            report(b, what);
            break;
          }
        }
      }
    } else buf += c;
  }
  return { hits, allowed };
}

/**
 * page-eyebrow — the line above a page's title names the hub the page sits in
 * (plan-operate-first-ux §3.3). `<AppPageHeader>` defaults it from the registry
 * (`appLabelForPath`), so a static `eyebrow="…"` is a second, hand-kept copy
 * that drifts ("Records", "Reporting", "Action queue" under hubs with other
 * names). A bound eyebrow (`:eyebrow="doc.kind"`) names something specific and
 * is not counted. Matched on `<AppPageHeader>` and `<AdminSectionHub>`.
 */
export const PAGE_EYEBROW_MARKER = "allow-page-eyebrow";

export function findStaticEyebrows(src: string) {
  const tpl = blankComments(templateOnly(src), "vue");
  const raw = src.split("\n");
  const hits: Hit[] = [];
  let allowed = 0;
  const OPEN = /<(?:AppPageHeader|AdminSectionHub)\b([^>]*)>/g;
  for (const m of tpl.matchAll(OPEN)) {
    const eb = /(?<![:\w-])eyebrow="([^"]*)"/.exec(m[1]!);
    if (!eb) continue;
    const line = lineAt(tpl, m.index! + m[0].indexOf(eb[0]));
    const open = lineAt(tpl, m.index!);
    const marked = [open - 1, open - 2, open - 3, line - 1].some((i) =>
      new RegExp(`(//|<!--|/\\*|\\*|#).*?${PAGE_EYEBROW_MARKER}:[ \\t]*(?!-->|\\*/)\\S`).test(raw[i] ?? ""),
    );
    if (marked) {
      allowed += 1;
      continue;
    }
    hits.push({ line, text: trim(`eyebrow="${eb[1]}" — leave it out; the header names the hub`) });
  }
  return { hits, allowed };
}

/* ────────────────────────────── button-shape ───────────────────────────── */

/**
 * A button given a rectangle's corner (docs/plan-glass-shapes.md §3: buttons
 * are capsules, icon-only buttons circles). Looks at `<AppButton>`,
 * `<ActionButton>`, `<button>` and anything wearing `appButtonVariants()`: the
 * radius utilities and literal radii on the tag, the line that builds a class
 * list from `appButtonVariants()` in script, and the SFC's own style rules that
 * name a button (or a class one of those tags carries).
 *
 * Single-line fields are capsules too: `<AppSelectTrigger>`, `<DateInput>` and
 * `<DateTimeInput>` draw the pill, so a `rounded-md` on one squares a filter or
 * a form field beside pill inputs. (`<AppInput>` and native `<select>` are held
 * to the pill by unlayered CSS in theme-app.css, so a class there cannot win.)
 */
export const BUTTON_SHAPE_MARKER = "allow-shape";
/** `rounded`, `rounded-md`, `sm:rounded-t-lg`, `rounded-[10px]`; never `-full` / `-none`. */
const RADIUS_CLASS =
  /(?<![\w-])rounded(?:-(?:t|r|b|l|s|e|tl|tr|br|bl|ss|se|es|ee))?(?:-(?:xs|sm|md|lg|xl|2xl|3xl|\[\d{1,2}(?:\.\d+)?(?:px|rem|em)\]))?(?![\w-])/;
const RADIUS_DECL =
  /(?:border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius|borderRadius)\s*:\s*["'`]?([^;"'`}\]]+)/g;
const BUTTON_TAG = /^(?:AppButton|ActionButton|button|AppSelectTrigger|DateInput|DateTimeInput)$/;
const ANY_TAG = /<([A-Za-z][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)\/?>/g;

/** A length that squares a corner: not zero, not a token, not the 999px pill. */
function literalRadius(value: string): boolean {
  const bare = value.replace(/(?:var|calc)\((?:[^()]|\([^()]*\))*\)/g, " ");
  return [...bare.matchAll(/(?<![\w.-])(\d*\.?\d+)(?:px|rem|em)\b/g)].some((m) => Number(m[1]) > 0 && Number(m[1]) < 99);
}

const squares = (line: string) =>
  RADIUS_CLASS.test(line) || [...line.matchAll(RADIUS_DECL)].some((m) => literalRadius(m[1]!));

export function findButtonShapes(src: string, kind: "vue" | "ts" = "vue") {
  const raw = src.split("\n");
  const code = blankComments(src, kind);
  const lines = code.split("\n");
  /** line (0-based) → the line its tag or rule starts on, for the marker lookup. */
  const found = new Map<number, number>();
  const hit = (i: number, from = i) => void (found.has(i) || found.set(i, from));
  const classes = new Set<string>();

  if (kind === "vue") {
    const tpl = blankComments(templateOnly(src), "vue");
    for (const m of tpl.matchAll(ANY_TAG)) {
      const [whole, name, attrs] = m as unknown as string[];
      if (!BUTTON_TAG.test(name!) && !/\bappButtonVariants\(/.test(attrs!)) continue;
      for (const c of attrs!.matchAll(/(?<![:\w-])class="([^"]*)"/g)) for (const n of c[1]!.split(/\s+/)) if (n) classes.add(n);
      const first = lineAt(tpl, m.index!) - 1;
      whole!.split("\n").forEach((l, i) => {
        if (squares(l)) hit(first + i, first);
      });
    }
  }

  // Script (and .ts): the line that builds a class list from appButtonVariants().
  const inTemplate = kind === "vue" ? templateOnly(src).split("\n") : [];
  lines.forEach((line, i) => {
    if (inTemplate[i]?.trim()) return;
    if (/\bappButtonVariants\(/.test(line) && squares(line)) hit(i);
  });

  if (kind === "vue") {
    const names = [...classes].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const target = new RegExp(`(?<![.#\\w-])button(?![\\w-])${names.length ? `|\\.(?:${names.join("|")})(?![\\w-])` : ""}`);
    for (const block of styleBlocks(src)) {
      const body = blankComments(block.body, "css");
      for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!target.test(rule[1]!)) continue;
        const bodyAt = rule.index! + rule[1]!.length + 1;
        const from = block.startLine - 1 + lineAt(body, rule.index! + rule[1]!.search(/\S/)) - 1;
        for (const d of rule[2]!.matchAll(RADIUS_DECL)) {
          if (literalRadius(d[1]!)) hit(block.startLine - 1 + lineAt(body, bodyAt + d.index!) - 1, from);
        }
      }
    }
  }

  const hits: Hit[] = [];
  let allowed = 0;
  for (const [i, from] of [...found].sort((a, b) => a[0] - b[0])) {
    if (hasMarker(raw, i, BUTTON_SHAPE_MARKER, 2) || hasMarker(raw, from, BUTTON_SHAPE_MARKER, 2)) allowed += 1;
    else hits.push({ line: i + 1, text: trim(raw[i] ?? "") });
  }
  return { hits, allowed };
}

/**
 * What makes a route one that calls a model: the providers' own names, and the
 * helpers under core/server/utils that use them (tests/shared/ai-model-calls
 * fails when a new one is not listed). Indexing on upload (ingestItem) is not
 * here: it serves no person's AI surface.
 */
export const AI_MODEL_CALLS = [
  "getLlmProvider",
  "chargeForCompletion",
  "chargeForEmbedding",
  "suggestGoverningFlags",
  "ocrSourcePage",
  "retrieveRagContext",
  "retrieveLedgerContext",
  "readStatementPdf",
  "reviewPastRows",
  "readSentence",
  "classifyPayees",
  "readUploadedPaper",
] as const;

/**
 * Server routes that spend on a model, or sit under `api/ai/`, without asking
 * who may (docs/plan-ai-access.md §4 P2), and model-calling routes that leave no
 * activity row for the operator (§4 P8). The helpers are matched by name because
 * Nitro auto-imports them. One finding per file.
 */
export function findUngatedAiRoute(src: string, file: string): { hits: { line: number; text: string }[]; allowed: number } {
  const code = blankComments(src, "ts");
  const model = new RegExp(`\\b(${AI_MODEL_CALLS.join("|")})\\b`).exec(code);
  if (!model && !/(^|\/)api\/ai\//.test(file)) return { hits: [], allowed: 0 };
  const line = model ? code.slice(0, model.index).split("\n").length : 1;
  const finding = (text: string) => ({ hits: [{ line, text }], allowed: 0 });
  // A marker needs its reason.
  const marked = (name: string) => new RegExp(`(//|/\\*|\\*)[^\\n]*${name}:[ \\t]*(?!\\*/)\\S`).test(src);
  let allowed = 0;

  // A model call also needs `spends`, which is where the per-person cap is.
  const gated = model ? /\brequireAiAccess\s*\([^;]*\bspends:\s*true/ : /\brequireAiAccess\s*\(/;
  if (!gated.test(code)) {
    if (!marked("allow-ai-access")) {
      return finding(model ? `${model[1]} without requireAiAccess(…, { spends: true })` : "api/ai route without requireAiAccess");
    }
    allowed = 1;
  }
  if (model && !/\brecordAiActivity\s*\(/.test(code)) {
    if (!marked("allow-ai-activity")) return finding(`${model[1]} without recordAiActivity(…)`);
    allowed = 1;
  }
  return { hits: [], allowed };
}

/* ──────────────────────────────── saving-states ────────────────────────── */

/**
 * saving-states — a screen's own "saving" flag (docs/spec-saving-state.md).
 * `useSaving()` keeps the values, freezes the form, names the pressed button
 * and blocks a second press; a hand-rolled flag did one of the four.
 *
 * Flags a ref declared with a saving word (`saving`, `isSubmitting`,
 * `rowBusy`, `deletingId`) and a written-out "Saving…" label. A label passed
 * as `saving-label` is the shared button's own.
 * Work that is not a save: tag it `allow-saving-state: <why>`.
 */
export const SAVING_STATE_MARKER = "allow-saving-state";
const SAVING_WORD =
  "saving|submitting|busy|working|sending|posting|deleting|removing|creating|updating|processing|uploading|applying|importing|publishing|approving|deciding|archiving|voting|resending|retiring|inviting";
const SAVING_REF = new RegExp(`\\bconst\\s+(?:(?:is)?(?:${SAVING_WORD})\\w*|\\w+(?:${SAVING_WORD}))\\s*=\\s*(?:shallowRef|ref|useState)\\b`, "i");
const SAVING_LABEL = /["'`>]\s*Saving(?:…|\.\.\.)/;

export function findSavingStates(src: string) {
  return scanLines(src, "vue", SAVING_STATE_MARKER, (line) => {
    if (SAVING_REF.test(line)) return "ref";
    return SAVING_LABEL.test(line) && !/saving-?label/i.test(line) ? "label" : false;
  });
}

/**
 * raw-error-text (core/shared/failure-reason.ts) — a screen that reads a caught
 * error's `.message` / `.statusMessage`, on the error or its response body.
 *
 * An error is a name bound by `catch (x)` / `.catch((x) =>`, or one that says
 * so (`e`, `err`, `error`, `loadError`), also as a ref's `.value`. A name last
 * bound to `spaceErrorOf(…)` and its kin holds words already made readable, and
 * a `console.` line is for developers. Anything else: `allow-raw-error: <why>`.
 */
export const RAW_ERROR_MARKER = "allow-raw-error";

export function findRawErrorText(src: string, kind: "vue" | "ts") {
  const caught = [...src.matchAll(/\bcatch\s*\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!.replace(/\$/g, "\\$"));
  const name = `(?:${[...new Set(["e", "err", "error", "[a-z]\\w*Error", ...caught])].join("|")})`;
  const read = new RegExp(
    `(?<![.\\w$])(${name})(?:\\s+as\\s+[^)]*\\)+)?!?(?:\\??\\.value)?!?(?:\\s+as\\s+[^)]*\\)+)?(\\??\\.data)?!?(?:\\s+as\\s+[^)]*\\)+)?\\??\\.(?:message|statusMessage)\\b`,
    "g",
  );
  return scanLines(src, kind, RAW_ERROR_MARKER, (line, i, lines) => {
    if (/\bconsole\.\w+\(/.test(line)) return false;
    // `const x = e as { data?: { message?: string } }`: the same read, one line early.
    if (/\bas \{[^;]*\bdata\?: \{[^}]*\b(?:message|statusMessage)\?:/.test(line)) return "cast";
    for (const m of line.matchAll(read)) {
      if (m[2]) return "body";
      const bound = new RegExp(`(?:\\bconst\\s+${m[1]}\\s*=|\\bcatch\\s*\\(\\s*\\(?\\s*${m[1]}\\b)`);
      // A template reads what the script binds, wherever the script is.
      let at = i;
      while (at >= 0 && !bound.test(lines[at]!)) at -= 1;
      const binding = at >= 0 ? lines[at]! : (lines.find((l) => bound.test(l)) ?? "");
      if (!/ErrorOf\(/.test(binding)) return "message";
    }
    return false;
  });
}

/* ──────────────────────────────── ai-marks ─────────────────────────────────── */

/**
 * ai-marks — a component that calls a model route carries the cost mark
 * (docs/plan-ai-companion.md §3.4, rule 3): `<AiSpendMark>` on the control whose
 * press spends credits. Or an `allow-ai-mark: <reason>` comment.
 *
 * WHAT IT SEES. A `.vue` file calls a model route when it
 *   1. names the route's URL in a string or template ("/api/ai/chat",
 *      `/api/governing/pages/${id}/ocr`), the routes being every server route
 *      that calls a model (the same names `audit:ai-access` keys on); or
 *   2. names the one fixed tail of a route with a dynamic segment ("/ocr",
 *      "/suggest-flags") as a quoted string, which is how a composable builds it; or
 *   3. calls a WRAPPER: a function in a composable or helper module whose body
 *      reaches 1 or 2 (or another wrapper), found by following the call chain
 *      to a fixed point. A file counts as calling it when it calls the
 *      composable that exposes it (`useAiChat(`) and the function by name.
 *      A wrapper its module does not return stands for the whole composable.
 *   4. calls the assistant's own front door, `openWith(...)` from
 *      `useAiAssistant`, which seeds a prompt the panel sends to the model.
 *
 * WHAT IT CANNOT SEE (it says so here rather than pass quietly):
 *   - Per control. It checks the file, not each button in it; a file with one
 *     mark and two paid controls passes. The placement sweep did the controls.
 *   - Whether a mark is stray. A mark on a free control is for review, not the gate.
 *   - Paid work with no model route in its path: embeddings written when a
 *     document is published (`ingestItem`) are background indexing, not a
 *     control that asks for AI.
 *   - A URL assembled from pieces beyond a fixed tail, an aliased import, a
 *     route reached through `provide`/`inject` or an event bus, and a paid
 *     call made by a child component that is handed the function as a prop.
 * A component that owns no paid button, or whose mark sits in the child that
 * does: tag it `allow-ai-mark: <why>`.
 */
export const AI_MARK_MARKER = "allow-ai-mark";

/** A wrapper a composable or helper exposes: calling `name` (after `use`) reaches a model route. */
export interface AiWrapper {
  /** The composable that exposes it (`useAiChat`), or null for a bare module. */
  use: string | null;
  /** The function's name, or null when the whole composable stands for it. */
  name: string | null;
}

export interface AiMarkContext {
  /** One regex per model route: its URL in a string or template literal. */
  routes: RegExp[];
  /** The fixed tails of routes that end in something after a dynamic segment. */
  tails: RegExp[];
  wrappers: AiWrapper[];
}

/** The seed wrapper: the assistant's front door auto-sends a prompt to the model. */
export const AI_SEED_WRAPPERS: AiWrapper[] = [{ use: "useAiAssistant", name: "openWith" }];

const regexEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A server route file's URL (`/api/ai/chat`, `/api/x/[id]/ocr`), or null when it is not under `server/api`. */
export function serverRouteUrl(file: string): string | null {
  const at = file.indexOf("server/api/");
  if (at === -1) return null;
  const rest = file
    .slice(at + "server/api/".length)
    .replace(/\.(?:get|post|put|patch|delete)\.ts$/, "")
    .replace(/\.ts$/, "")
    .replace(/(?:^|\/)index$/, "");
  return `/api/${rest}`.replace(/\/$/, "");
}

/** The route calls a model (any of the names `audit:ai-access` keys on), in code rather than in a comment. */
export function callsModel(src: string): boolean {
  return new RegExp(`\\b(${AI_MODEL_CALLS.join("|")})\\b`).test(blankComments(src, "ts"));
}

/** Matchers for one route URL: the whole URL, and the fixed tail after its last dynamic segment. */
export function aiRouteMatchers(url: string): { route: RegExp; tail: RegExp | null } {
  const segments = url.split("/").filter(Boolean);
  const dynamic = (s: string) => /^\[.+\]$/.test(s);
  const body = segments.map((s) => (dynamic(s) ? "(?:\\$\\{[^}]*\\}|[^/\"'`\\s?]+)" : regexEscape(s))).join("/");
  const route = new RegExp(`/${body}(?![\\w/-])`);
  const last = segments.map(dynamic).lastIndexOf(true);
  const tail = last >= 0 && last < segments.length - 1 ? segments.slice(last + 1).join("/") : "";
  return { route, tail: tail ? new RegExp(`["'\`]/${regexEscape(tail)}["'\`]`) : null };
}

export function aiMarkContext(modelRouteUrls: string[], wrappers: AiWrapper[] = AI_SEED_WRAPPERS): AiMarkContext {
  const m = modelRouteUrls.map(aiRouteMatchers);
  return { routes: m.map((x) => x.route), tails: m.flatMap((x) => (x.tail ? [x.tail] : [])), wrappers };
}

const FUNCTION_DECL =
  /(?:\basync\s+function\s+(\w+)|\bfunction\s+(\w+)|\b(?:const|let)\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:<[^>\n]*>\s*)?(?:\([^)\n]*\)|[\w$]+)\s*(?::\s*[^=\n]+?)?\s*=>)/g;

/** The nearest function declared above `index`, by name. */
function enclosingFunction(code: string, index: number): string | null {
  let name: string | null = null;
  for (const m of code.matchAll(FUNCTION_DECL)) {
    if (m.index! >= index) break;
    name = m[1] ?? m[2] ?? m[3] ?? name;
  }
  return name;
}

/** The first composable a module exports (`export function useX`, `export const useX`). */
function exportedComposable(code: string): string | null {
  return /\bexport\s+(?:async\s+)?(?:function|const)\s+(use[A-Z]\w*)/.exec(code)?.[1] ?? null;
}

/** A name a module hands back: in a returned object, or exported on its own. */
function exposes(code: string, name: string): boolean {
  return (
    new RegExp(`\\breturn\\s*\\{[\\s\\S]*?(?<![\\w$.])${name}(?![\\w$])`).test(code) ||
    new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function|const)\\s+${name}\\b`).test(code)
  );
}

/** A line that only declares or destructures the wrapper, which is not a call to it. */
function declaresWrapper(line: string, w: AiWrapper): boolean {
  if (/^\s*import\b/.test(line)) return true;
  if (w.use && new RegExp(`\\b${w.use}\\s*\\(`).test(line)) return true;
  return !!w.name && new RegExp(`\\b(?:const|let|function)\\s+${w.name}\\b`).test(line);
}

export interface AiCallHit {
  line: number;
  text: string;
  /** The wrapper this hit is a call to, or null for a route named outright. */
  wrapper: AiWrapper | null;
}

/** Every place a source reaches a model route: named outright, or through a wrapper. */
export function aiCallHits(src: string, kind: "vue" | "ts", ctx: AiMarkContext): AiCallHit[] {
  // Strings are the point here, so blank comments only.
  const code = blankComments(src, kind);
  const lines = code.split("\n");
  const hits: AiCallHit[] = [];
  lines.forEach((line, i) => {
    if (/^\s*import\b/.test(line)) return;
    const named = ctx.routes.some((r) => r.test(line)) || ctx.tails.some((t) => t.test(line));
    if (named) hits.push({ line: i + 1, text: line.trim().slice(0, 110), wrapper: null });
  });
  for (const w of ctx.wrappers) {
    if (w.use && !new RegExp(`\\b${w.use}\\s*\\(`).test(code)) continue;
    const reach = w.name ? new RegExp(`(?<![\\w$])${w.name}(?![\\w$])`) : new RegExp(`\\b${w.use}\\s*\\(`);
    lines.forEach((line, i) => {
      if (!reach.test(line) || (w.name && declaresWrapper(line, w))) return;
      // A bare list of names (`return { send, reset }`) hands a function back; it does not call it.
      if (w.name && (/^\s*(?:[\w$]+\s*,\s*)*[\w$]+\s*,?\s*$/.test(line) || /\breturn\s*\{[^()]*\}?;?\s*$/.test(line))) return;
      hits.push({ line: i + 1, text: line.trim().slice(0, 110), wrapper: w });
    });
  }
  return hits.sort((a, b) => a.line - b.line);
}

/**
 * The wrappers a non-component module defines: each function whose body reaches
 * a model route (or a wrapper already known). The caller runs it to a fixed point.
 */
export function aiWrappersIn(src: string, ctx: AiMarkContext): AiWrapper[] {
  const code = blankComments(src, "ts");
  const codeLines = code.split("\n");
  const use = exportedComposable(code);
  const found: AiWrapper[] = [];
  const add = (w: AiWrapper) => {
    if (!found.some((f) => f.use === w.use && f.name === w.name)) found.push(w);
  };
  for (const hit of aiCallHits(src, "ts", ctx)) {
    const lineText = codeLines[hit.line - 1] ?? "";
    const seedName = hit.wrapper?.name;
    // `ask: openWith,` in a returned object: the property is the new name.
    const alias = seedName ? new RegExp(`^\\s*(\\w+)\\s*:\\s*${seedName}\\s*,?\\s*$`).exec(lineText)?.[1] : undefined;
    if (alias) {
      add({ use, name: alias });
      continue;
    }
    // To the end of the hit's line, so a one-line `const run = (q) => ask(q)` names itself.
    const offset = codeLines.slice(0, hit.line).join("\n").length;
    const fn = enclosingFunction(code, offset);
    if (fn && exposes(code, fn)) add({ use, name: fn });
    else if (use) add({ use, name: null });
  }
  return found;
}

/** A component (or page) that reaches a model route without the mark or a reason. */
export function findUnmarkedAiCall(src: string, file: string, ctx: AiMarkContext) {
  const kind = file.endsWith(".vue") ? "vue" : "ts";
  const hits = aiCallHits(src, kind, ctx);
  if (!hits.length) return { hits: [], allowed: 0 };
  if (/<AiSpendMark\b/.test(blankComments(src, kind))) return { hits: [], allowed: 0 };
  if (new RegExp(`(//|/\\*|\\*|<!--)[^\\n]*${AI_MARK_MARKER}:[ \\t]*(?!\\*/|-->)\\S`).test(src)) return { hits: [], allowed: 1 };
  const first = hits[0]!;
  const via = first.wrapper ? ` (calls ${first.wrapper.name ?? first.wrapper.use})` : "";
  return { hits: [{ line: first.line, text: `reaches a model route without <AiSpendMark>${via}: ${first.text}` }], allowed: 0 };
}

/* ──────────────────────────────── asset-sizes ──────────────────────────────── */

/**
 * asset-sizes — an image is shown at a named Directus preset (`?key=<preset>`,
 * core/shared/asset-url.ts), never at a size, crop, format or quality spelled
 * out in the URL. Directus stores a copy per size asked for, and will refuse
 * anything but a preset (docs/plan-directus-image-presets.md). Flags:
 *   size    — `?width=`, `&height=`, `fit=`, `quality=`, `transforms=`, `background=`, `withoutEnlargement=`
 *   format  — `format=png|jpg|jpeg|webp|avif|tiff` (not `format=csv`, `format=mjml`…)
 *   object  — a size object handed to an asset helper or read: `getUrl(id, { width…`,
 *             a `query: { width… }`, or a size set on a query: `params.set("width", …)`
 *   preset  — `key=<name>` on an asset URL, where Directus defines no such preset
 * A line with another service's absolute URL and no `assets/` is skipped. Or an
 * `allow-asset-size: <reason>` comment (a URL that isn't a Directus asset).
 */
export const ASSET_SIZE_MARKER = "allow-asset-size";
const PRESET_NAMES = new Set<string>(ASSET_PRESETS);

export function findCustomAssetSizes(src: string, kind: "vue" | "ts") {
  return scanLines(src, kind, ASSET_SIZE_MARKER, (line) => {
    // Another service's URL (an avatar generator, a map) on a line with no Directus asset.
    if (/https?:\/\//.test(line) && !/assets\//.test(line)) return false;
    if (/[?&](?:width|height|fit|quality|transforms|background|withoutEnlargement)=/.test(line)) return "size";
    if (/[?&]format=(?:png|jpe?g|webp|avif|tiff)\b/i.test(line)) return "format";
    if (/\b(?:getUrl|imageUrl|getDirectusAssetUrl|readAsset\w*)\s*\([^)]*\{\s*(?:width|height|fit|format|quality)\s*:/.test(line)) return "object";
    if (/\bquery:\s*\{[^}]*\b(?:width|height|fit|quality)\s*:/.test(line)) return "object";
    if (/\.set\(\s*["'](?:width|height|fit|quality|transforms|withoutEnlargement)["']/.test(line)) return "object";
    if (/assets\//.test(line)) {
      for (const m of line.matchAll(/[?&]key=([a-z0-9-]+)(?![\w$-])/g)) if (!PRESET_NAMES.has(m[1]!)) return "preset";
    }
    return false;
  });
}
