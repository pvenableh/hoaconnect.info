/**
 * Following a template into its child components, by Nuxt's auto-import name.
 *
 * Shared by `tests/components/sheet-form-buttons.test.ts` (every button in a
 * sheet's form is typed) and `audit:form-dialogs` (a raw Dialog whose form
 * lives in a child component). A tag resolves to its file by Nuxt's component
 * name (directory prefix + file name, a repeated leading word dropped); tags
 * that resolve to nothing here (shadcn `ui/`, NuxtLink, third-party) are not
 * followed. A child's own overlays (dialogs, sheets, menus, popovers) teleport
 * to `<body>`, so they are cut from the child's template before it is read and
 * not followed: what they hold is not inside the parent's form or dialog.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const walkVue = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return p.endsWith(join("components", "ui")) ? [] : walkVue(p);
    return p.endsWith(".vue") ? [p] : [];
  });

const pascal = (s: string) =>
  s
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");

/**
 * Nuxt's component name for a file under a components dir: each directory
 * PascalCased, then the file name, with the file name's leading words dropped
 * where they repeat the end of the prefix (Members/MembersPage → MembersPage).
 */
export function nuxtName(componentsDir: string, file: string): string {
  const segs = relative(componentsDir, file).replace(/\.vue$/, "").split(sep).map(pascal);
  let base = segs.pop()!;
  if (base === "Index" && segs.length) base = "";
  const prefix = segs.join("");
  for (let i = 0; i < segs.length; i++) {
    const tail = segs.slice(i).join("");
    if (base.startsWith(tail)) return segs.slice(0, i).join("") + base;
  }
  return prefix + base;
}

const COMPONENT_DIRS = [join("app", "components"), join("core", "app", "components")];
let index: Map<string, string> | null = null;

/** Component name → file, for the app's and core's components (ui/ excluded). */
export function componentIndex(): Map<string, string> {
  if (index) return index;
  index = new Map();
  for (const dir of COMPONENT_DIRS) {
    try {
      for (const f of walkVue(dir)) index.set(nuxtName(dir, f), f);
    } catch {
      // core may have no components dir
    }
  }
  return index;
}

export const templateOf = (src: string) => {
  const a = src.indexOf("<template");
  const b = src.lastIndexOf("</template>");
  return a < 0 || b < 0 ? "" : src.slice(a, b);
};

const COMPONENT_TAG = /<([A-Z][A-Za-z0-9]*)\b/g;

// Overlays that teleport to <body>.
const TELEPORTED = [
  "Teleport",
  "AppBottomSheet",
  "DialogContent",
  "AppDialogContent",
  "AlertDialogContent",
  "SheetContent",
  "AppSheetContent",
  "PopoverContent",
  "AppPopoverContent",
  "DropdownMenuContent",
  "AppDropdownMenuContent",
  "SelectContent",
  "AppSelectContent",
];
export const inPage = (tpl: string) =>
  TELEPORTED.reduce((t, tag) => t.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "g"), ""), tpl);

/**
 * The block itself plus every component template it reaches (each with its
 * teleported overlays cut), by file. `where` names the tag that reached it.
 */
export function reachedTemplates(
  block: string,
  notFollowed: ReadonlySet<string> = new Set(),
): { where: string; tpl: string }[] {
  const byName = componentIndex();
  const out: { where: string; tpl: string }[] = [{ where: "", tpl: block }];
  const seen = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    for (const m of out[i]!.tpl.matchAll(COMPONENT_TAG)) {
      const file = byName.get(m[1]!);
      if (!file || seen.has(file) || notFollowed.has(m[1]!)) continue;
      seen.add(file);
      out.push({ where: m[1]!, tpl: inPage(templateOf(readFileSync(file, "utf8"))) });
    }
  }
  return out;
}
