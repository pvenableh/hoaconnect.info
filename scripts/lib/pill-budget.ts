/**
 * Pill-budget resolver (calm shell P2b, spec-calm-shell §5).
 *
 * Counts pill-shaped controls the way the browser draws them: a page's own
 * tags, every component it renders (recursively), and the layout's chrome.
 * The pure parts (`scanSource`, `isPillTag`) are table-tested in
 * tests/scripts/pill-budget.test.ts; the tree walk (`createResolver`) reads
 * the repo.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, blankComments, hasMarker, lineAt } from "./audit-kit";
import { componentIndex, templateOf } from "./vue-components";

/** Repeated elements count this much in the page report; once in the gate. */
export const LOOP_WEIGHT = Number(process.env.PILL_LOOP_WEIGHT ?? 1);
export const PAGE_BUDGET = 8;
export const MAX_DEPTH = 6;

const PILL_CLASS = /\brounded-full\b|\brounded-\[999px\]|\brounded-pill\b|\bvariant="pill"/;
/** An explicit non-pill radius on the same tag wins over a component's default. */
const RADIUS_OVERRIDE = /\brounded-(none|sm|md|lg|xl|2xl)\b|\brounded-\[\d{1,2}px\]/;
/** Always pill-shaped, by what they are. */
const PILL_TAGS = new Set(["TabsTrigger", "ToggleGroupItem", "Toggle", "Badge", "UBadge"]);
const INTERACTIVE = new Set([
  "button", "a", "input", "select", "textarea", "label", "summary",
  "NuxtLink", "NuxtLinkLocale", "RouterLink", "UButton", "ULink", "Button", "AppButton", "ActionButton",
]);
/** Shape is a circle, not a pill. */
const AVATAR = /Avatar|\bavatar\b/;
/** Never counted and never entered: the calm-shell primitives draw no pills (P2a). */
export const CALM = new Set(["AppTabLine", "AppStatusDot", "AppFactsLine", "AppSplitButton", "AppHeaderMore"]);
/**
 * Pill by their own file, not by a class on the tag a page writes. Counted once
 * per use times the weight (a strip of items), and not entered. `site` is the
 * file and a pattern for the line(s) that make it a pill, so the gate sees them.
 */
/** Dock weight 0: not drawn at 1440px (measured, see scripts/fixtures/pill-budget-browser.json); the gate still counts its CSS site. */
export const OWN_PILL: Record<string, { weight: number; site: { file: string; re: RegExp } }> = {
  AppButton: { weight: 1, site: { file: "app/components/App/button-variants.ts", re: /"rounded-full"/ } },
  AppSegmentedControl: { weight: 3, site: { file: "app/components/App/SegmentedControl.vue", re: /border-radius:\s*999px/ } },
  AppSubNav: { weight: 5, site: { file: "app/components/App/SubNav.vue", re: /border-radius:\s*999px/ } },
  AppDock: { weight: 0, site: { file: "app/components/App/Dock.vue", re: /border-radius:\s*999px/ } },
};

export interface Site {
  line: number;
  tag: string;
  inLoop: boolean;
  allowed: boolean;
  /** Inside an overlay, a transient branch or a desktop-hidden element: in the gate, not in the page report. */
  hidden: boolean;
}
export interface Use {
  name: string;
  inLoop: boolean;
  attrs: string;
  line: number;
  allowed: boolean;
  hidden: boolean;
}
export interface Scan {
  sites: Site[];
  uses: Use[];
  /** Controls (button, link, input, AppButton…) in the template, loops counted once. */
  controls: number;
  /** The template's first tag is itself a pill, so the component is a pill wherever it is used. */
  rootPill: boolean;
}

/** Overlays render in a portal, closed until opened: not on the page as drawn. */
const OVERLAY = new Set([
  "Teleport", "Dialog", "AppDialog", "DialogContent", "AppDialogContent", "AlertDialogContent", "SheetContent", "AppSheetContent",
  "AppBottomSheet", "AppSlideOver", "AppSlideOverShell", "Sheet", "Drawer", "DrawerContent",
  "DropdownMenuContent", "AppDropdownMenuContent", "PopoverContent", "AppPopoverContent", "SelectContent",
  "TooltipContent", "HoverCardContent", "ContextMenuContent", "CommandDialog", "AppSpotlight", "AppAssistantPanel",
]);

/** Not drawn at 1440px on first paint: an inactive tab panel, a phone-only element. */
const NOT_AT_DESKTOP = /\b(?:sm|md|lg|xl):hidden\b|\bTabsContent\b|\bv-show="false"/;

/** A `v-if` on a transient state (loading, empty, error, an open form): not the settled first paint. */
const TRANSIENT_IF = /\sv-if="\s*(?!!)[^"]*(?:loading|pending|error|empty|skeleton|open|editing|creating|sheet|dialog|modal|confirm|expanded|menu|show[A-Z]\w*)[^"]*"/i;

const VOID = new Set(["input", "img", "br", "hr", "meta", "link", "source", "area", "col", "embed", "wbr"]);
const TAG = /<(\/?)([A-Za-z][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;

/** Pill by tag name and attributes alone (no component lookup). */
export function isPillTag(tag: string, attrs: string): boolean {
  if (AVATAR.test(tag) || AVATAR.test(attrs)) return false;
  if (RADIUS_OVERRIDE.test(attrs) && !PILL_TAGS.has(tag)) return false;
  const icon = /aria-label/.test(attrs) && (/\bsize-\d|\bh-\d+\s+w-\d+|\bw-\d+\s+h-\d+|size="icon/.test(attrs));
  if (icon) return false;
  if (PILL_TAGS.has(tag)) return true;
  if (!PILL_CLASS.test(attrs)) return false;
  // A dot or a thumb is a circle; a chip carries horizontal padding or is a control.
  return INTERACTIVE.has(tag) || /\bpx-\d|\bpx-\[/.test(attrs);
}

/** Scan one SFC: pill sites, component uses, control count, root shape. */
export function scanSource(src: string): Scan {
  const blanked = blankComments(src, "vue");
  const start = blanked.indexOf("<template");
  const tpl = start < 0 ? "" : templateOf(blanked);
  const base = start < 0 ? 0 : start;
  const raw = src.split("\n");
  const out: Scan = { sites: [], uses: [], controls: 0, rootPill: false };
  const stack: { name: string; loop: boolean; hidden: boolean }[] = [];
  let first = true;
  for (const m of tpl.matchAll(TAG)) {
    const [, closing, name, attrs, selfClose] = m as unknown as string[];
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (name === "template" && first) continue;
    const line = lineAt(blanked, base + m.index!);
    const hidden =
      OVERLAY.has(name!) ||
      NOT_AT_DESKTOP.test(attrs!) ||
      TRANSIENT_IF.test(attrs!) ||
      stack.some((s) => s.hidden);
    const inLoop = /\sv-for=/.test(attrs!) || stack.some((s) => s.loop);
    const allowed = hasMarker(raw, line - 1, "allow-pill");
    const isComponent = /^[A-Z]/.test(name!);
    if (INTERACTIVE.has(name!) && !hidden) out.controls += 1;
    if (isPillTag(name!, attrs!)) {
      out.sites.push({ line, tag: name!, inLoop, allowed, hidden });
      if (first && name !== "template") out.rootPill = true;
    } else if (isComponent && !PILL_TAGS.has(name!)) {
      out.uses.push({ name: name!, inLoop, attrs: attrs!, line, allowed, hidden });
    }
    first = false;
    if (!selfClose && !VOID.has(name!)) stack.push({ name: name!, loop: inLoop, hidden });
  }
  return out;
}

/** An `OWN_PILL` component's use is exempt when it is an icon-only round button or carries another radius. */
export function ownPillUseCounts(name: string, attrs: string): boolean {
  if (!(name in OWN_PILL)) return false;
  if (RADIUS_OVERRIDE.test(attrs)) return false;
  if (/aria-label/.test(attrs) && /size="icon/.test(attrs)) return false;
  return true;
}

export interface Weighed {
  own: number;
  children: number;
  chrome: number;
  controls: number;
}

const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

export function createResolver() {
  const names = componentIndex();
  const scans = new Map<string, Scan>();
  const scanOf = (file: string) => {
    let s = scans.get(file);
    if (!s) scans.set(file, (s = scanSource(read(file))));
    return s;
  };

  /** Weighted pill count of one file and everything under it. */
  function weigh(file: string, ctxLoop: boolean, depth: number, seen: Set<string>): { n: number; controls: number } {
    if (depth > MAX_DEPTH || seen.has(file)) return { n: 0, controls: 0 };
    const next = new Set(seen).add(file);
    const s = scanOf(file);
    let n = 0;
    let controls = s.controls;
    for (const site of s.sites) if (!site.allowed && !site.hidden) n += site.inLoop || ctxLoop ? LOOP_WEIGHT : 1;
    for (const u of s.uses) {
      if (u.allowed || u.hidden || CALM.has(u.name)) continue;
      const loop = u.inLoop || ctxLoop;
      if (ownPillUseCounts(u.name, u.attrs)) {
        n += OWN_PILL[u.name]!.weight * (loop ? LOOP_WEIGHT : 1);
        controls += 1;
        continue;
      }
      if (u.name in OWN_PILL) continue; // exempt use
      const target = names.get(u.name);
      if (!target) continue;
      if (scanOf(target).rootPill) {
        n += loop ? LOOP_WEIGHT : 1;
        controls += 1;
        continue;
      }
      const r = weigh(target, loop, depth + 1, next);
      n += r.n;
      controls += r.controls;
    }
    return { n, controls };
  }

  const layoutOf = (src: string, file: string) =>
    /layout:\s*["'`]([\w-]+)["'`]/.exec(src)?.[1] ?? (file.startsWith("app/pages/[slug]/") ? "auth" : null);

  function page(file: string): Weighed & { layout: string | null } {
    const src = read(file);
    const layout = layoutOf(src, file);
    const s = scanOf(file);
    let own = 0;
    for (const site of s.sites) if (!site.allowed && !site.hidden) own += site.inLoop ? LOOP_WEIGHT : 1;
    let children = 0;
    let controls = s.controls;
    for (const u of s.uses) {
      if (u.allowed || u.hidden || CALM.has(u.name)) continue;
      const loop = u.inLoop;
      if (ownPillUseCounts(u.name, u.attrs)) {
        own += OWN_PILL[u.name]!.weight * (loop ? LOOP_WEIGHT : 1);
        controls += 1;
        continue;
      }
      if (u.name in OWN_PILL) continue;
      const target = names.get(u.name);
      if (!target) continue;
      if (scanOf(target).rootPill) {
        own += loop ? LOOP_WEIGHT : 1;
        controls += 1;
        continue;
      }
      const r = weigh(target, loop, 1, new Set([file]));
      children += r.n;
      controls += r.controls;
    }
    let chrome = 0;
    if (layout) {
      const lf = `app/layouts/${layout}.vue`;
      try {
        const r = weigh(lf, false, 0, new Set());
        chrome += r.n;
        controls += r.controls;
      } catch {
        /* layout not found */
      }
    }
    return { own, children, chrome, controls, layout };
  }

  /** Gate sites: unique (file, line) pill sites in the tree, plus the own-pill files' own lines. */
  function gateSites(files: string[]): { file: string; line: number; text: string; key?: string }[] {
    const found: { file: string; line: number; text: string; key?: string }[] = [];
    let allowed = 0;
    for (const file of files) {
      const s = scanOf(file);
      const raw = read(file).split("\n");
      for (const site of s.sites) {
        if (site.allowed) allowed += 1;
        else found.push({ file, line: site.line, text: (raw[site.line - 1] ?? "").trim().slice(0, 100), key: site.tag });
      }
    }
    for (const [name, { site }] of Object.entries(OWN_PILL)) {
      const raw = read(site.file).split("\n");
      raw.forEach((l, i) => {
        if (site.re.test(l)) found.push({ file: site.file, line: i + 1, text: l.trim().slice(0, 100), key: name });
      });
    }
    return Object.assign(found, { allowed });
  }

  return { page, gateSites, scanOf };
}
