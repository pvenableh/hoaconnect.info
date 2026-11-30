/**
 * Every button in a sheet that holds a <form> declares its `type` (plan
 * sessions 6 and 17, E§6d).
 *
 * WHY THIS TEST EXISTS: the shadcn Button (and so AppButton) has no default
 * `type`, so inside a <form> it is a submit button. A sheet's form exists so
 * Enter and ⌘↩ submit it; a typeless "Move up" or "Add" inside the same form
 * would save the record instead. The footer counts too: its primary joins the
 * form with `form="…"`, and its Cancel must not.
 *
 * Child components are followed: a component used inside the sheet is read
 * (and the components it uses, and so on), so a sheet whose <form> lives in a
 * shared component (RequestsRequestForm) counts as holding a form, and a
 * typeless button inside PostingPause fails here. A tag resolves to a file by
 * Nuxt's auto-import name (directory prefix + file name); tags that resolve to
 * nothing here (shadcn ui, NuxtLink, third-party) are not followed, and a
 * child's dialogs and menus are skipped, since they teleport out of the form.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return p.endsWith(join("components", "ui")) ? [] : walk(p);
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
function nuxtName(componentsDir: string, file: string): string {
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
const byName = new Map<string, string>();
for (const dir of COMPONENT_DIRS) {
  try {
    for (const f of walk(dir)) byName.set(nuxtName(dir, f), f);
  } catch {
    // core may have no components dir
  }
}

const templateOf = (src: string) => {
  const a = src.indexOf("<template");
  const b = src.lastIndexOf("</template>");
  return a < 0 || b < 0 ? "" : src.slice(a, b);
};

const COMPONENT_TAG = /<([A-Z][A-Za-z0-9]*)\b/g;

// Overlays that teleport to <body>: their buttons are not inside the sheet's
// form in the DOM, so a child component's dialog or menu is left out (and not
// followed). The sheet's own block is read whole, as before.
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
const inPage = (tpl: string) =>
  TELEPORTED.reduce((t, tag) => t.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "g"), ""), tpl);

// The button components are what this test reads, not containers of buttons.
const NOT_FOLLOWED = new Set(["AppBottomSheet", "AppButton"]);

/** The sheet's own block plus every component template it reaches, by file. */
function reached(block: string): { where: string; tpl: string }[] {
  const out: { where: string; tpl: string }[] = [{ where: "", tpl: block }];
  const seen = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    for (const m of out[i]!.tpl.matchAll(COMPONENT_TAG)) {
      const file = byName.get(m[1]!);
      if (!file || seen.has(file) || NOT_FOLLOWED.has(m[1]!)) continue;
      seen.add(file);
      out.push({ where: ` (via ${m[1]})`, tpl: inPage(templateOf(readFileSync(file, "utf8"))) });
    }
  }
  return out;
}

// A `>` inside a quoted attribute (`v-if="n > 0"`) does not end the tag.
const BUTTON_TAG = /<(AppButton|Button|button)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;

function typelessButtons(src: string): string[] {
  const found: string[] = [];
  for (const sheet of src.matchAll(/<AppBottomSheet\b[\s\S]*?<\/AppBottomSheet>/g)) {
    const parts = reached(sheet[0]);
    if (!parts.some((p) => p.tpl.includes("<form"))) continue;
    for (const { where, tpl } of parts) {
      for (const tag of tpl.matchAll(BUTTON_TAG)) {
        if (!/\stype=|\s:type=/.test(tag[0])) found.push(tag[0].replace(/\s+/g, " ").slice(0, 90) + where);
      }
    }
  }
  return found;
}

describe("sheet forms", () => {
  const files = [...walk("app"), ...walk(join("core", "app"))];

  it("resolves component names the way Nuxt does", () => {
    expect(byName.get("RequestsRequestForm")).toMatch(/requests[/\\]RequestForm\.vue$/);
    expect(byName.get("RestrictionsPostingPause")).toMatch(/Restrictions[/\\]PostingPause\.vue$/);
    expect(byName.get("MembersServiceHistory")).toMatch(/Members[/\\]ServiceHistory\.vue$/);
    expect(byName.get("AppSwitch")).toMatch(/App[/\\]Switch\.vue$/);
  });

  it("finds sheets with forms to check", () => {
    const withForms = files.filter((f) =>
      [...readFileSync(f, "utf8").matchAll(/<AppBottomSheet\b[\s\S]*?<\/AppBottomSheet>/g)].some((s) =>
        reached(s[0]).some((p) => p.tpl.includes("<form")),
      ),
    );
    expect(withForms.length).toBeGreaterThan(5);
  });

  it("follows a form that lives in a child component", () => {
    const src = readFileSync(join("app", "pages", "[slug]", "requests", "index.vue"), "utf8");
    const sheet = src.match(/<AppBottomSheet\b[\s\S]*?<\/AppBottomSheet>/)![0];
    expect(reached(sheet).some((p) => p.where.includes("RequestsRequestForm") && p.tpl.includes("<form"))).toBe(true);
  });

  it("no typeless button in a sheet's form", () => {
    const bad = files.flatMap((f) => typelessButtons(readFileSync(f, "utf8")).map((t) => `${f}: ${t}`));
    expect(bad).toEqual([]);
  });
});
