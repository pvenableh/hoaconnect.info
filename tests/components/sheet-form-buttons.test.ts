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
 * Nuxt's auto-import name (scripts/lib/vue-components.ts, shared with
 * audit:form-dialogs); tags that resolve to nothing here (shadcn ui, NuxtLink,
 * third-party) are not followed, and a child's dialogs and menus are skipped,
 * since they teleport out of the form.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { componentIndex, reachedTemplates, walkVue as walk } from "../../scripts/lib/vue-components";

const byName = componentIndex();

// The button components are what this test reads, not containers of buttons.
const NOT_FOLLOWED = new Set(["AppBottomSheet", "AppButton"]);

/** The sheet's own block plus every component template it reaches, by file. */
const reached = (block: string) =>
  reachedTemplates(block, NOT_FOLLOWED).map((p) => ({ ...p, where: p.where ? ` (via ${p.where})` : "" }));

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
