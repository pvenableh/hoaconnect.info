import { describe, it, expect } from "vitest";
import {
  definedClasses,
  findCustomAssetSizes,
  findBareEmptyStates,
  findBoxes,
  findBrokenGlobals,
  findColorLiterals,
  findCssColors,
  findDeadThemeClasses,
  findDetachedPromises,
  findFilterPills,
  findFormDialogs,
  findHoverReveals,
  findHeadingLabels,
  findHydrationPending,
  findCardAnatomy,
  findPageH1s,
  findPageTitleMismatches,
  routeOfPageFile,
  findNativeDialogs,
  findRawButtons,
  findButtonShapes,
  findRawDateInputs,
  findRawTypeSizes,
  findUnresolvedComponents,
  overlayRegion,
  parseComponentNames,
  findUngatedAiRoute,
  aiMarkContext,
  aiRouteMatchers,
  aiWrappersIn,
  callsModel,
  findUnmarkedAiCall,
  serverRouteUrl,
  findSavingStates,
  findRawErrorText,
} from "../../scripts/lib/audit-matchers";
import {
  blockBodies,
  contrastRatio,
  gradePair,
  parseColor,
  parseDeclarations,
  resolveValue,
} from "../../scripts/lib/contrast";
import { blankComments, hasMarker } from "../../scripts/lib/audit-kit";

/**
 * Phase 8 — every audit's PURE matcher gets a table: a hit, a near miss, and the
 * allow marker. The audits themselves are proved on the real tree (and by a
 * deliberate violation); these keep a regex tweak from quietly turning a gate
 * vacuous, which is exactly how the round-2 hairline regex matched nothing.
 */

const sfc = (tpl: string, extra = "") => `<template>\n${tpl}\n</template>\n${extra}`;

describe("blankComments / hasMarker", () => {
  it("blanks comments but keeps line numbers and URLs", () => {
    const src = "a // gone\nconst u = 'https://x.dev'; /* gone\nstill */ b";
    const out = blankComments(src, "ts");
    expect(out.split("\n")).toHaveLength(3);
    expect(out).toContain("https://x.dev");
    expect(out).not.toContain("gone");
  });
  it("finds a marker on the line or within lookback above", () => {
    const raw = ["// allow-x: because", "", "foo()"];
    expect(hasMarker(raw, 2, "allow-x", 2)).toBe(true);
    expect(hasMarker(raw, 2, "allow-x", 1)).toBe(false);
  });
});

describe("native-dialogs", () => {
  const cases: [string, string, number][] = [
    ["bare confirm with a string", `if (confirm("Delete?")) go();`, 1],
    ["bare prompt with a template", "const n = prompt(`Name for ${x}`)", 1],
    ["window.alert", `window.alert("hi")`, 1],
    ["useConfirm's confirm takes an OBJECT", `await confirm({ title: "Delete?" })`, 0],
    ["a method named confirm", `dialog.confirm("x")`, 0],
    ["a declaration", `function confirm(a) { return a }`, 0],
    ["documentation: window.confirm() with empty parens", `<code>window.confirm()</code>`, 0],
    ["in a comment", `// confirm("nope")`, 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findNativeDialogs(src, "ts").hits).toHaveLength(count);
  });
  it("honours allow-native-dialog", () => {
    const r = findNativeDialogs(`// allow-native-dialog: legacy embed\nconfirm("x")`, "ts");
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
});

describe("raw-date-inputs", () => {
  const cases: [string, string, number][] = [
    ["type=date", `<input type="date" v-model="d" />`, 1],
    ["datetime-local", `<input type='datetime-local' />`, 1],
    ["bound :type", `<input :type="'date'" />`, 1],
    ["type=text is fine", `<input type="text" />`, 0],
    ["type=time is out of scope", `<input type="time" />`, 0],
    ["an attribute that merely ends in 'type'", `<Foo input-type="date" />`, 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findRawDateInputs(src).hits).toHaveLength(count);
  });
  it("honours the marker", () => {
    expect(findRawDateInputs(`<!-- allow-raw-date-input: print form -->\n<input type="date">`).allowed).toBe(1);
  });
});

describe("color-literals", () => {
  const cases: [string, string, number][] = [
    ["text-gray-500", `<p class="text-gray-500">`, 1],
    ["bg-emerald-600", `<div class="bg-emerald-600 p-2">`, 1],
    ["hover variant still caught", `class="hover:bg-red-100"`, 1],
    ["bg-white", `<div class="bg-white">`, 1],
    ["semantic token is fine", `<p class="text-destructive t-text-muted bg-success/15">`, 0],
    ["a class that merely contains the words", `<p class="gray-matter text-grayscale">`, 0],
    ["no rung, no palette class", `<p class="text-red">`, 0],
    ["in a comment", `<!-- bg-red-500 -->`, 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findColorLiterals(src).hits).toHaveLength(count);
  });
  it("honours allow-color-literal", () => {
    expect(findColorLiterals(`<!-- allow-color-literal: brand swatch -->\n<i class="bg-blue-500">`).allowed).toBe(1);
  });
});

describe("css-colors", () => {
  const cases: [string, string, number][] = [
    ["hex in a rule", `.a { color: #fff; }`, 1],
    ["rgba in a rule", `.a { background: rgba(0,0,0,.5); }`, 1],
    ["token definition is exempt", `  --theme-bg: light-dark(#fff, #000);`, 0],
    ["var() use is fine", `.a { color: var(--theme-text-primary); }`, 0],
    ["rgb(var(...)) is fine", `.a { color: rgb(var(--x) / 0.5); }`, 0],
    ["url(#id) is not a colour", `.a { fill: url(#grad); }`, 0],
    ["comment", `/* #fff */`, 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findCssColors(src).hits).toHaveLength(count);
  });
  it("offsets line numbers by the style block start", () => {
    expect(findCssColors(`\n.a { color: #fff; }`, 10).hits[0]!.line).toBe(11);
  });
  it("honours allow-css-color", () => {
    expect(findCssColors(`/* allow-css-color: printed design */\n.a { color: #fff; }`).allowed).toBe(1);
  });
});

describe("dead-theme-classes", () => {
  const defined = definedClasses(`
    .t-text-primary { color: red; }
    .hover\\:t-bg-subtle:hover { }
    .ios-card, .glass-edge::before { }
    @utility type-label { }
    /* .t-in-comment { } */
  `.replace(/\\:/g, ":"));
  it("collects selectors and @utility, not comments", () => {
    expect(defined.has("t-text-primary")).toBe(true);
    expect(defined.has("ios-card")).toBe(true);
    expect(defined.has("type-label")).toBe(true);
    expect(defined.has("t-in-comment")).toBe(false);
  });
  const cases: [string, string, number][] = [
    ["defined class", `<p class="t-text-primary">`, 0],
    ["undefined class", `<p class="t-card-flat p-2">`, 1],
    ["variant prefix checks the bare class", `<p class="hover:t-nope">`, 1],
    ["two dead classes on one line", `<p class="t-aaa t-bbb">`, 2],
    ["the same dead class twice on a line counts once", `<p class="t-aaa t-aaa">`, 1],
    ["tailwind utilities are not theme classes", `<p class="text-sm tracking-wide type-x-y-z-not">`, 1],
    ["comment", `<!-- class="t-gone" -->`, 0],
    ["template-literal prefix", "<p :class=\"`t-text-${tone}`\">", 0],
    ["a compared string is a value", `<Card v-if="a || reason === 'ios-install'">`, 0],
    ["compared on the left", `<p v-if="'ios-old' !== reason">`, 0],
    ["a case label", `case "type-a": return 1;`, 0],
    ["a class in a ternary is still a class", `<p :class="on ? 't-nope' : ''">`, 1],
    ["a class keyed by a comparison is still a class", `<p :class="{ 't-nope': x === 'a' }">`, 1],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findDeadThemeClasses(src, defined).hits).toHaveLength(count);
  });
  it("strict (script) mode needs the word class on the line", () => {
    expect(findDeadThemeClasses(`const r = ref<"ios-old">(null)`, defined, undefined, true).hits).toHaveLength(0);
    expect(findDeadThemeClasses(`const className = "t-nope"`, defined, undefined, true).hits).toHaveLength(1);
  });
  it("honours allow-dead-class", () => {
    expect(findDeadThemeClasses(`<!-- allow-dead-class: runtime -->\n<p class="t-zz">`, defined).allowed).toBe(1);
  });
});

describe("unresolved-components", () => {
  const known = parseComponentNames(
    [
      `export const AppEmptyState: typeof import("../app/components/App/EmptyState.vue")['default']`,
      `export const LazyAppEmptyState: LazyComponent<typeof import("../x.vue")['default']>`,
      `export const FeedItem: typeof import("../app/components/feed/FeedItem.vue")['default']`,
    ].join("\n"),
  );
  it("parses names and Lazy prefixes", () => {
    expect(known.has("AppEmptyState")).toBe(true);
    expect(known.has("FeedItem")).toBe(true);
  });
  const cases: [string, string, number][] = [
    ["a known component", `<AppEmptyState title="x" />`, 0],
    ["the kebab-case form of a known one", `<app-empty-state />`, 0],
    ["the prefix-duplicated name Nuxt does NOT generate", `<FeedFeedItem :item="i" />`, 1],
    ["a built-in", `<NuxtLink to="/">x</NuxtLink>`, 0],
    ["an html tag", `<div><span>x</span></div>`, 0],
    ["svg tags", `<svg><path d="" /><linearGradient /></svg>`, 0],
    ["markup inside an attribute value is text", `<input placeholder="<mj-body><mj-text>" />`, 0],
    ["a comment", `<!-- <Ghost /> -->`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findUnresolvedComponents(sfc(tpl), known).hits).toHaveLength(count);
  });
  it("a component destructured in script setup resolves", () => {
    const src = `<script setup>\nconst [DefineRow, ReuseRow] = createReusableTemplate();\nconst { Inner: Shown } = parts;\n</script>\n${sfc("<DefineRow /><ReuseRow /><Shown />")}`;
    expect(findUnresolvedComponents(src, known).hits).toHaveLength(0);
  });
  it("a locally imported component resolves", () => {
    const src = `<script setup>\nimport Local from "./Local.vue";\n</script>\n${sfc("<Local />")}`;
    expect(findUnresolvedComponents(src, known).hits).toHaveLength(0);
  });
  it("honours allow-unresolved-component", () => {
    expect(findUnresolvedComponents(sfc(`<!-- allow-unresolved-component: dynamic -->\n<Ghost />`), known).allowed).toBe(1);
  });
});

describe("heading-labels", () => {
  const cases: [string, string, number][] = [
    ["uppercase + tracking + text-xs", `<h3 class="text-xs uppercase tracking-wide">Group</h3>`, 1],
    ["type-label on a heading", `<h4 class="type-label uppercase">x</h4>`, 1],
    ["a real heading", `<h2 class="text-xl font-semibold">Title</h2>`, 0],
    ["small but not uppercase", `<h3 class="text-xs t-text-muted">x</h3>`, 0],
    ["uppercase but large", `<h1 class="uppercase tracking-wide text-3xl">x</h1>`, 0],
    ["a <p> label is the fix", `<p class="text-xs uppercase tracking-wide">x</p>`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findHeadingLabels(sfc(tpl)).hits).toHaveLength(count);
  });
  it("honours the marker", () => {
    expect(findHeadingLabels(sfc(`<!-- allow-heading-label: outline needs it -->\n<h3 class="text-xs uppercase">x</h3>`)).allowed).toBe(1);
  });
});

describe("raw-buttons", () => {
  const cases: [string, string, number][] = [
    ["a raw button", `<button type="button" @click="x">Go</button>`, 1],
    ["button on its own line", `<button\n  class="x"\n>`, 1],
    ["the Button component", `<Button variant="outline">Go</Button>`, 0],
    ["a tag that merely starts with button", `<buttonish />`, 0],
    ["in a comment", `<!-- <button> -->`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findRawButtons(sfc(tpl)).hits).toHaveLength(count);
  });
  it("honours allow-raw-button within two lines", () => {
    expect(findRawButtons(sfc(`<!-- allow-raw-button: calendar cell -->\n<button>x</button>`)).allowed).toBe(1);
  });
});

describe("type-scale", () => {
  const cases: [string, string, number][] = [
    ["text-[13px]", sfc(`<p class="text-[13px]">`), 1],
    ["leading-[15px]", sfc(`<p class="leading-[15px]">`), 1],
    ["two on one line", sfc(`<p class="text-[11px] leading-[14px]">`), 2],
    ["tailwind scale", sfc(`<p class="text-sm leading-6">`), 0],
    ["a type-* class", sfc(`<p class="type-label">`), 0],
    ["rem arbitrary value is not pixels", sfc(`<p class="text-[0.8rem]">`), 0],
    ["font-size in a style block", sfc("<p />", `<style>\n.a { font-size: 13px; }\n</style>`), 1],
    ["font-size via var()", sfc("<p />", `<style>\n.a { font-size: var(--x); }\n</style>`), 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findRawTypeSizes(src).hits).toHaveLength(count);
  });
  it("honours allow-type-px", () => {
    expect(findRawTypeSizes(sfc(`<!-- allow-type-px: icon label -->\n<p class="text-[9px]">`)).allowed).toBe(1);
  });
});

describe("empty-states", () => {
  const cases: [string, string, number][] = [
    ["bare 'No X yet'", `<p class="text-sm">No requests yet.</p>`, 1],
    ["'No X found'", `<div>No documents found</div>`, 1],
    ["inside AppEmptyState", `<AppEmptyState title="No requests yet" description="Create one" />`, 0],
    ["inside a wrapped AppEmptyState", `<AppEmptyState>\n  <template #title>No requests yet</template>\n</AppEmptyState>`, 0],
    ["a search outcome is not an empty collection", `<p>No results found</p>`, 0],
    ["a prop of a component that owns its empty state", `<Chart empty-title="No members yet" />`, 0],
    ["ordinary prose", `<p>No worries.</p>`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findBareEmptyStates(sfc(tpl)).hits).toHaveLength(count);
  });
  it("honours allow-bare-empty", () => {
    expect(findBareEmptyStates(sfc(`<!-- allow-bare-empty: inline note -->\n<p>No pets on file.</p>`)).allowed).toBe(1);
  });
});

describe("vue-global", () => {
  const cases: [string, string, number][] = [
    ["compound selector after :global() — dropped by the compiler", ".a :global(.dark) .child { color: red }", 1],
    ["whole selector inside :global()", ":global(.dark .child) { color: red }", 0],
    ["a lone :global() rule", ":global(.dark) { color: red }", 0],
    ["a list of :global() selectors", ":global(.a), :global(.b) { color: red }", 0],
  ];
  it.each(cases)("%s", (_n, css, count) => {
    expect(findBrokenGlobals(`<template><i/></template>\n<style scoped>\n${css}\n</style>`).hits).toHaveLength(count);
  });
});

describe("detached-promises", () => {
  const cases: [string, string, number][] = [
    ["void call", `void notifyUsers(x);`, 1],
    ["void call with a catch", `void ingestItem(a, b).catch(() => {});`, 1],
    ["floating .catch statement", `notifyResident(org, cr).catch((e) => log(e));`, 1],
    ["bare waitUntil", `event.waitUntil(work());`, 1],
    ["void 0 is not a detached promise", `const u = void 0;`, 0],
    ["awaited with a catch", `await refresh(id).catch(() => {});`, 0],
    ["returned", `return send(x).catch(() => null);`, 0],
    ["assigned", `const p = send(x).catch(() => null);`, 0],
    ["collected by Promise.all", `rows.map((r) => gen(r).catch(() => []))`, 0],
    ["a continuation line of an awaited chain", `  ).catch(() => null);`, 0],
    ["comment", `// void notify()`, 0],
  ];
  it.each(cases)("%s", (_n, src, count) => {
    expect(findDetachedPromises(src).hits).toHaveLength(count);
  });
  it("honours allow-detached-promise", () => {
    const r = findDetachedPromises(`// allow-detached-promise: best-effort cache warm\nvoid warm();`);
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
});

describe("nested boxes (overlay-boxes / settings-boxes)", () => {
  const cases: [string, string, number][] = [
    ["ios-card", `<div class="ios-card p-4">`, 1],
    ["Card component", `<Card class="p-4">`, 1],
    ["AppCard, the project's wrapper of Card", `<AppCard class="p-4">`, 1],
    ["a Card part is not a box", `<CardContent class="p-4">`, 0],
    ["tinted + radius + padding", `<div class="t-bg-subtle rounded-lg p-4">`, 1],
    ["hand-bordered box", `<div class="border rounded-xl p-3">`, 1],
    ["ios-card--thing is sanctioned", `<div class="ios-card ios-card--thing">`, 0],
    ["a pill", `<span class="border rounded-full p-1">`, 0],
    ["an input", `<input class="border rounded-lg p-2" />`, 0],
    ["a divider", `<div class="border-b py-2">`, 0],
    ["a popover", `<div class="absolute border rounded-lg p-2">`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findBoxes(sfc(tpl)).findings).toHaveLength(count);
  });
  it("honours allow-nested-box", () => {
    expect(findBoxes(sfc(`<!-- allow-nested-box: receipt -->\n<div class="ios-card">`)).things).toBe(1);
  });
  it("overlayRegion covers the overlay primitive's element only", () => {
    const tpl = [
      `<div class="ios-card">outside</div>`,
      `<AppBottomSheet v-model:open="o">`,
      `  <div class="ios-card">inside</div>`,
      `</AppBottomSheet>`,
    ].join("\n");
    const src = sfc(tpl);
    const found = findBoxes(src, overlayRegion(src)).findings;
    expect(found).toHaveLength(1);
    expect(found[0]!.text).toContain("inside");
  });
  it.each(["AppDialogContent", "AppSheetContent"])("%s, a wrapper of a stock overlay, is an overlay", (tag) => {
    const src = sfc([`<${tag}>`, `  <div class="ios-card">inside</div>`, `</${tag}>`].join("\n"));
    expect(findBoxes(src, overlayRegion(src)).findings).toHaveLength(1);
  });
});

describe("page-h1", () => {
  const cases: [string, string, number][] = [
    ["a raw h1", `<h1 class="text-2xl">Finances</h1>`, 1],
    ["h1 alone on its line", `<h1\n  class="x"\n>`, 1],
    ["two on one line", `<h1>a</h1><h1>b</h1>`, 2],
    ["an h2", `<h2 class="type-section">x</h2>`, 0],
    ["AppPageHeader", `<AppPageHeader title="Finances" />`, 0],
    ["a tag that starts with h1", `<h1x />`, 0],
    ["in a comment", `<!-- <h1>old</h1> -->`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findPageH1s(sfc(tpl)).hits).toHaveLength(count);
  });
  it("ignores <h1 in script", () => {
    expect(findPageH1s(sfc(`<p />`, `<script setup>\nconst s = "<h1>";\n</script>`)).hits).toHaveLength(0);
  });
  it("honours allow-page-h1 within two lines", () => {
    expect(findPageH1s(sfc(`<!-- allow-page-h1: public landing -->\n<h1>Welcome</h1>`)).allowed).toBe(1);
  });
});

describe("page-title", () => {
  const labels = ["Today"];
  const cases: [string, string, string[], number][] = [
    ["a title that is the entry's label", `<AppPageHeader title="Today" />`, labels, 0],
    ["a title that is another entry's label at the same path", `<AppPageHeader title="Money" />`, ["Money", "Payments"], 0],
    ["a title that is not the label", `<AppPageHeader title="Dashboard" />`, labels, 1],
    ["a title on its own line, not the label", `<AppPageHeader\n  eyebrow="Records"\n  title="Governing documents"\n/>`, labels, 1],
    ["a bound title has no static text, so it is not counted", `<AppPageHeader :title="t('x')" />`, labels, 0],
    ["a page with no AppPageHeader", `<h1>Hi</h1>`, labels, 0],
  ];
  it.each(cases)("%s", (_, tpl, ls, count) => {
    expect(findPageTitleMismatches(sfc(tpl), ls).hits).toHaveLength(count);
  });
  it("honours allow-page-title with a reason", () => {
    const r = findPageTitleMismatches(sfc(`<!-- allow-page-title: the link text is kept for a bookmark -->\n<AppPageHeader title="Dashboard" />`), labels);
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
  it("does not honour allow-page-title without a reason", () => {
    const r = findPageTitleMismatches(sfc(`<!-- allow-page-title: -->\n<AppPageHeader title="Dashboard" />`), labels);
    expect(r.hits).toHaveLength(1);
    expect(r.allowed).toBe(0);
  });
  it("maps a page file to its route", () => {
    expect(routeOfPageFile("app/pages/[slug]/admin/payments/index.vue")).toBe("/admin/payments");
    expect(routeOfPageFile("app/pages/[slug]/index.vue")).toBe("/");
    expect(routeOfPageFile("app/pages/[slug]/admin/settings/data.vue")).toBe("/admin/settings/data");
    expect(routeOfPageFile("app/pages/[slug]/admin/payments/charges/[id].vue")).toBeNull();
    expect(routeOfPageFile("app/components/pages/DashboardPage.vue")).toBeNull();
  });
});

describe("form-dialogs", () => {
  const cases: [string, string, number][] = [
    ["a Dialog with an Input", `<Dialog v-model:open="o">\n  <DialogContent>\n    <Input v-model="x" />\n  </DialogContent>\n</Dialog>`, 1],
    ["a Dialog with a native form", `<Dialog>\n<form @submit="s"></form>\n</Dialog>`, 1],
    ["a Dialog with a Select", `<Dialog>\n<Select v-model="t"><SelectTrigger /></Select>\n</Dialog>`, 1],
    ["a Dialog with no control", `<Dialog>\n<DialogContent><img src="a.png" /></DialogContent>\n</Dialog>`, 0],
    ["only part tags", `<DialogContent><Input /></DialogContent>`, 0],
    ["an AlertDialog with a field", `<AlertDialog>\n<Input />\n</AlertDialog>`, 0],
    ["InputGroup is not an Input", `<Dialog>\n<InputGroup />\n</Dialog>`, 0],
    ["the field is after the Dialog closes", `<Dialog>\n<p>x</p>\n</Dialog>\n<Input />`, 0],
    ["a self-closing Dialog", `<Dialog :open="o" />\n<Input />`, 0],
    ["two form dialogs", `<Dialog>\n<Input />\n</Dialog>\n<Dialog>\n<Textarea />\n</Dialog>`, 2],
    ["AppBottomSheet", `<AppBottomSheet v-model:open="o">\n<Input />\n</AppBottomSheet>`, 0],
    ["a Dialog with an AppInput (the wrapper of a stock field)", `<Dialog>\n<AppDialogContent>\n<AppInput v-model="x" />\n</AppDialogContent>\n</Dialog>`, 1],
    ["a Dialog with an AppTextarea (the wrapper of a stock field)", `<Dialog>\n<AppTextarea v-model="n" />\n</Dialog>`, 1],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findFormDialogs(sfc(tpl)).hits).toHaveLength(count);
  });
  it("reports the Dialog's line", () => {
    expect(findFormDialogs(sfc(`<p />\n<Dialog>\n<Input />\n</Dialog>`)).hits[0]?.line).toBe(3);
  });
  it("honours allow-form-dialog within two lines", () => {
    expect(findFormDialogs(sfc(`<!-- allow-form-dialog: wizard -->\n<Dialog>\n<Input />\n</Dialog>`)).allowed).toBe(1);
  });
  it("follows child components when given them, and names the one holding the form", () => {
    const kids = (body: string) =>
      body.includes("<UploadPanel") ? [{ where: "", tpl: body }, { where: "UploadPanel", tpl: `<form><input /></form>` }] : [{ where: "", tpl: body }];
    const tpl = `<Dialog>\n<AppDialogContent><UploadPanel /></AppDialogContent>\n</Dialog>`;
    expect(findFormDialogs(sfc(tpl)).hits).toHaveLength(0);
    expect(findFormDialogs(sfc(tpl), kids).hits[0]?.text).toMatch(/form in UploadPanel/);
    expect(findFormDialogs(sfc(`<Dialog>\n<Viewer />\n</Dialog>`), kids).hits).toHaveLength(0);
  });
});

describe("filter-pills", () => {
  const cases: [string, string, number][] = [
    ["a pill and its active modifier", `<button class="filter-pill" :class="{ 'filter-pill--active': on }">`, 1],
    ["in a bound class array", `<Button :class="['filter-pill', x]">`, 1],
    ["two pills", `<a class="filter-pill"></a><a class="filter-pill"></a>`, 2],
    ["only the modifier", `<a :class="{ 'filter-pill--active': on }">`, 0],
    ["a longer class", `<a class="filter-pills-row">`, 0],
    ["the segmented control", `<AppSegmentedControl v-model="s" :items="i" />`, 0],
    ["in a comment", `<!-- was a filter-pill row -->`, 0],
  ];
  it.each(cases)("%s", (_n, tpl, count) => {
    expect(findFilterPills(sfc(tpl)).hits).toHaveLength(count);
  });
  it("ignores the class in <style>", () => {
    expect(findFilterPills(sfc(`<p />`, `<style>\n.filter-pill { color: red; }\n</style>`)).hits).toHaveLength(0);
  });
  it("honours allow-filter-pill within two lines", () => {
    expect(findFilterPills(sfc(`<!-- allow-filter-pill: legacy report -->\n<a class="filter-pill">`)).allowed).toBe(1);
  });
});

describe("contrast maths", () => {
  it("parses hex, rgb, hsl; rejects alpha and unknowns", () => {
    expect(parseColor("#fff")).toEqual([255, 255, 255]);
    expect(parseColor("#0f151d")).toEqual([15, 21, 29]);
    expect(parseColor("rgb(0, 122, 163)")).toEqual([0, 122, 163]);
    expect(parseColor("hsl(0 0% 100%)")).toEqual([255, 255, 255]);
    expect(parseColor("rgba(255,255,255,0.5)")).toBeNull();
    expect(parseColor("color-mix(in srgb, red, blue)")).toBeNull();
  });
  it("black on white is 21:1; identical is 1:1", () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 1);
    expect(contrastRatio([9, 9, 9], [9, 9, 9])).toBe(1);
  });
  const css = `
    html.theme-app { --fg: light-dark(#111111, #eeeeee); --bg: light-dark(#ffffff, #000000); --alias: var(--fg);
      --weak: light-dark(#cccccc, #333333); --blend: color-mix(in srgb, red, blue); }
    @media (x) { html.theme-app { --extra: #123456; } }
  `;
  const decls = new Map<string, string>();
  for (const b of blockBodies(css, "html.theme-app")) for (const [k, v] of parseDeclarations(b)) decls.set(k, v);
  it("merges every top-level block of a selector", () => {
    expect(decls.has("--fg")).toBe(true);
  });
  it("resolves var() chains and light-dark() per mode", () => {
    expect(resolveValue("var(--alias)", decls, "light")).toBe("#111111");
    expect(resolveValue("var(--alias)", decls, "dark")).toBe("#eeeeee");
  });
  it("grades a pair in both modes, and fails a weak or unresolvable one", () => {
    expect(gradePair({ fg: "--alias", bg: "--bg", min: 4.5 }, decls, "light").ok).toBe(true);
    expect(gradePair({ fg: "--alias", bg: "--bg", min: 4.5 }, decls, "dark").ok).toBe(true);
    expect(gradePair({ fg: "--weak", bg: "--bg", min: 4.5 }, decls, "light").ok).toBe(false);
    const unresolved = gradePair({ fg: "--blend", bg: "--bg", min: 4.5 }, decls, "light");
    expect(unresolved.ok).toBe(false);
    expect(unresolved.ratio).toBeNull();
    expect(gradePair({ fg: "--missing", bg: "--bg", min: 4.5 }, decls, "light").reason).toMatch(/not declared/);
  });
});

describe("findHydrationPending", () => {
  const page = (script: string, tpl: string) => `<script setup lang="ts">\n${script}\n</script>\n<template>\n${tpl}\n</template>\n`;
  const call = (destructure: string, opts = "{ server: false }") =>
    `const { ${destructure} } = await useAsyncData("k", () => load(), ${opts});`;
  const FIX = `const pending = computed(() => status.value === "idle" || status.value === "pending");`;

  it.each([
    ["pending read by the template", call("data, pending"), `<div v-if="pending">Loading</div>`, 1],
    ["an aliased pending", call("data: rows, pending: busy"), `<Spinner v-if="busy" />`, 1],
    ["pending passed as a prop", call("data, pending"), `<List :loading="pending" />`, 1],
    ["status compared to pending", call("data, status: st"), `<Sk v-if="st === 'pending'" />`, 1],
    ["a computed that only wraps pending", `${call("data, pending")}\nconst loading = computed(() => pending.value);\n`, `<p v-if="loading" />`, 1],
    ["the fix: status with idle counted", `${call("data, status")}\n${FIX}`, `<div v-if="pending" />`, 0],
    ["status compared with idle too", call("data, status: st"), `<Sk v-if="st === 'idle' || st === 'pending'" />`, 0],
    ["guarded by !data (true on both sides)", `${call("data, pending")}\nconst loading = computed(() => pending.value || !data.value);\n`, `<p v-if="loading" />`, 0],
    ["a server-rendered call", call("data, pending", "{}"), `<div v-if="pending" />`, 0],
    ["pending not used in the template", call("data, pending"), `<p>{{ data }}</p>`, 0],
  ])("%s", (_label, script, tpl, count) => {
    expect(findHydrationPending(page(script, tpl)).hits).toHaveLength(count);
  });

  it("honours allow-hydration-pending", () => {
    const r = findHydrationPending(page(call("data, pending"), `<!-- allow-hydration-pending: client-only -->\n<div v-if="pending" />`));
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
});

describe("card-anatomy", () => {
  const cases: [string, string, number][] = [
    ["a CardHeader", `<AppCard><CardHeader><CardTitle>x</CardTitle></CardHeader></AppCard>`, 1],
    ["a CardFooter with one button", `<CardFooter><AppButton>Go</AppButton></CardFooter>`, 1],
    ["a CardFooter with two buttons counts the part and the stack", `<CardFooter class="flex"><AppButton>A</AppButton><AppButton>B</AppButton></CardFooter>`, 2],
    ["raw buttons in a footer count too", `<CardFooter><button>A</button><button>B</button></CardFooter>`, 2],
    ["AppCard with CardContent only", `<AppCard><CardContent>x</CardContent></AppCard>`, 0],
    ["a near miss (AppCardHeader)", `<AppCardHeader />`, 0],
    ["a pattern component", `<AppRecordTile to="/" title="1A" />`, 0],
    ["a tag in a comment", `<!-- <CardHeader> -->`, 0],
  ];
  it.each(cases)("%s", (_, tpl, count) => {
    expect(findCardAnatomy(sfc(tpl)).hits).toHaveLength(count);
  });
  it("honours allow-card-anatomy within two lines", () => {
    expect(findCardAnatomy(sfc(`<!-- allow-card-anatomy: form card -->\n<CardHeader>x</CardHeader>`)).allowed).toBe(1);
  });
});

describe("hover-reveal", () => {
  const cases: [string, string, number][] = [
    ["a descendant revealed by opacity", `.a:hover .tip { opacity: 1; }`, 1],
    ["a descendant revealed by display", `.a:hover > .tip { display: block; }`, 1],
    ["visibility visible", `.a:hover .tip { visibility: visible; }`, 1],
    ["a transform arriving at rest", `.a:hover .tip { transform: translateX(-50%) translateY(0); }`, 0],
    ["translateY(0) alone", `.a:hover .tip { transform: translateY(0); }`, 1],
    ["scale(1) on a descendant", `.a:hover .tip { transform: scale(1); }`, 1],
    ["a nudge is not a reveal", `.a:hover .icon { transform: translateX(2px); }`, 0],
    ["self opacity at 1", `.a:hover { opacity: 1; }`, 1],
    ["self dim to 0.9 is not a reveal", `.a:hover { opacity: 0.9; }`, 0],
    ["opacity 0 on hover hides", `.a:hover .tip { opacity: 0; }`, 0],
    ["a pseudo-element glow", `.a:hover::before { opacity: 0.1; }`, 1],
    ["colour only", `.a:hover { background: red; }`, 0],
    ["display none", `.a:hover .tip { display: none; }`, 0],
    ["inside (hover: hover)", `@media (hover: hover) { .a:hover .tip { opacity: 1; } }`, 0],
    ["inside (hover: hover) and (pointer: fine)", `@media (hover: hover) and (pointer: fine) { .a:hover .tip { opacity: 1; } }`, 0],
    ["inside (any-hover: hover) is flagged twice (the query, the rule)", `@media (any-hover: hover) { .a:hover .tip { opacity: 1; } }`, 2],
    ["inside (hover: none) is not safe", `@media (hover: none) { .a:hover .tip { opacity: 1; } }`, 1],
    ["nested in a supports block that is in a hover media", `@media (hover: hover) { @supports (a: b) { .a:hover .tip { opacity: 1; } } }`, 0],
    ["a selector list: one part reveals", `.x, .a:hover .tip { opacity: 1; }`, 1],
    [":not(:hover) is not a hover rule", `.a:not(:hover) .tip { opacity: 1; }`, 0],
    ["any-pointer alone", `@media (any-pointer: fine) { .a { color: red; } }`, 1],
    ["any-hover: none gating a hide", `@media (any-hover: none) { .tip { display: none; } }`, 1],
    ["a comment mentioning any-hover", `/* (any-hover: hover) */ .a { color: red; }`, 0],
    ["CSS nesting with &", `.a { &:hover .tip { opacity: 1; } }`, 1],
  ];
  it.each(cases)("%s", (_, css, count) => {
    expect(findHoverReveals(css)).toMatchObject({ hits: expect.any(Array) });
    expect(findHoverReveals(css).hits).toHaveLength(count);
  });
  it("reports the rule's line, offset by the block start", () => {
    expect(findHoverReveals(`\n.a:hover .tip { opacity: 1; }`, 10).hits[0]!.line).toBe(11);
  });
  it("honours allow-hover-reveal with a reason", () => {
    const r = findHoverReveals(`/* allow-hover-reveal: a desktop-only admin table */\n.a:hover .tip { opacity: 1; }`);
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
  it("does not honour allow-hover-reveal without a reason", () => {
    expect(findHoverReveals(`/* allow-hover-reveal: */\n.a:hover .tip { opacity: 1; }`).hits).toHaveLength(1);
  });
});

describe("findButtonShapes", () => {
  const sfc = (template: string, style = "") => `<template>\n${template}\n</template>\n<style scoped>\n${style}\n</style>\n`;
  const count = (src: string) => findButtonShapes(src).hits.length;

  it.each([
    [`<AppButton class="rounded-md">a</AppButton>`, 1],
    [`<ActionButton class="sm:rounded-t-lg">a</ActionButton>`, 1],
    [`<button class="rounded">a</button>`, 1],
    [`<button class="rounded-[10px]">a</button>`, 1],
    [`<button style="border-radius: 8px">a</button>`, 1],
    [`<NuxtLink :class="cn(appButtonVariants(), 'rounded-xl')">a</NuxtLink>`, 1],
    [`<AppButton\n  variant="outline"\n  class="rounded-2xl"\n>a</AppButton>`, 1],
    [`<button class="rounded-full">a</button>`, 0],
    [`<AppSelectTrigger class="w-44 rounded-md" aria-label="Category">`, 1],
    [`<DateInput id="from" v-model="from" class="rounded-lg" />`, 1],
    [`<AppSelectTrigger class="w-44" aria-label="Category">`, 0],
    [`<DateInput id="from" v-model="from" class="w-40" />`, 0],
    [`<button class="rounded-l-none rounded-[999px]">a</button>`, 0],
    [`<button class="rounded-[var(--shape-pill)]">a</button>`, 0],
    [`<div class="rounded-md">a</div>`, 0],
    [`<!-- <button class="rounded-md"> -->`, 0],
  ])("%s → %d", (template, want) => {
    expect(count(sfc(template))).toBe(want);
  });

  it("reads the SFC's own rules for a button or a class one carries", () => {
    expect(count(sfc(`<button class="row">a</button>`, `.row { border-radius: 8px; }`))).toBe(1);
    expect(count(sfc(`<div />`, `.x :deep(button) { border-top-left-radius: 0.5rem; }`))).toBe(1);
    expect(count(sfc(`<button class="row">a</button>`, `.row { border-radius: var(--shape-pill) 0 0 var(--shape-pill); }`))).toBe(0);
    expect(count(sfc(`<button class="row">a</button>`, `.row { border-radius: 50%; }\n.card { border-radius: 8px; }`))).toBe(0);
  });

  it("finds a class list built in script, and honours allow-shape", () => {
    expect(findButtonShapes(`const c = cn(appButtonVariants(), "rounded-md");`, "ts").hits).toHaveLength(1);
    const tagged = findButtonShapes(sfc(`<!-- allow-shape: a calendar cell -->\n<button class="rounded-md">a</button>`));
    expect([tagged.hits.length, tagged.allowed]).toEqual([0, 1]);
  });
});

describe("findUngatedAiRoute", () => {
  const route = "core/server/api/ai/x.post.ts";
  const elsewhere = "core/server/api/email/x.post.ts";

  it("wants an activity row from a route that calls a model", () => {
    const gated = 'await requireAiAccess(event, "ask", id, { spends: true }); getLlmProvider();';
    expect(findUngatedAiRoute(gated, route).hits[0]?.text).toContain("recordAiActivity");
    expect(findUngatedAiRoute(`// recordAiActivity(event)\n${gated}`, route).hits).toHaveLength(1);
    expect(findUngatedAiRoute(`// allow-ai-activity: a document, not a turn\n${gated}`, route)).toEqual({ hits: [], allowed: 1 });
    expect(findUngatedAiRoute(`// allow-ai-activity:\n${gated}`, route).hits).toHaveLength(1);
  });

  it("flags a model call or an api/ai route with no gate", () => {
    expect(findUngatedAiRoute("await chargeForEmbedding({});", elsewhere).hits).toHaveLength(1);
    expect(findUngatedAiRoute("export default 1;", route).hits).toHaveLength(1);
    expect(findUngatedAiRoute("// requireAiAccess(event)\ngetLlmProvider();", route).hits).toHaveLength(1);
  });

  it("wants `spends` on a gated route that calls a model, by any helper's name", () => {
    expect(findUngatedAiRoute('await requireAiAccess(event, "ask", id); getLlmProvider();', route).hits).toHaveLength(1);
    expect(findUngatedAiRoute("return ocrSourcePage(event, orgId, id);", elsewhere).hits).toHaveLength(1);
  });

  it("passes a gated route, a reasoned marker and an unrelated route", () => {
    const gated = 'await requireAiAccess(event, "ask", id, { spends: true }); getLlmProvider();';
    expect(findUngatedAiRoute(`${gated} await recordAiActivity(event, turn);`, route).hits).toHaveLength(0);
    expect(findUngatedAiRoute('await requireAiAccess(event, "ask", id);', route).hits).toHaveLength(0);
    expect(findUngatedAiRoute("// allow-ai-access: a cron\nexport default 1;", route)).toEqual({ hits: [], allowed: 1 });
    expect(findUngatedAiRoute("// allow-ai-access:\nexport default 1;", route).hits).toHaveLength(1);
    expect(findUngatedAiRoute("export default 1;", elsewhere).hits).toHaveLength(0);
  });
});

describe("saving-states", () => {
  const script = (line: string) => `<script setup lang="ts">\n${line}\n</script>\n<template><p /></template>`;
  it.each([
    ["const saving = ref(false);", 1],
    ["const isSubmitting = ref(false);", 1],
    ["const rowBusy = ref<string | null>(null);", 1],
    ["const deletingId = shallowRef<string>();", 1],
    ["const saving = useSaving();", 0],
    ["const loading = ref(false);", 0],
    ["const savings = computed(() => 1);", 0],
    ["// const saving = ref(false);", 0],
  ])("%s", (line, count) => {
    expect(findSavingStates(script(line)).hits).toHaveLength(count);
  });
  it.each([
    [`<AppButton>{{ busy ? "Saving…" : "Save" }}</AppButton>`, 1],
    [`<AppButton>Saving...</AppButton>`, 1],
    [`<AppButton :saving="saving.is()" saving-label="Saving…">Save</AppButton>`, 0],
    [`<p>Saving changes everything.</p>`, 0],
  ])("%s", (tpl, count) => {
    expect(findSavingStates(`<template>\n${tpl}\n</template>`).hits).toHaveLength(count);
  });
  it("honours allow-saving-state", () => {
    const r = findSavingStates(script("// allow-saving-state: reads the file on this device\nconst importing = ref(false);"));
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
});

describe("raw-error-text", () => {
  const count = (code: string) => findRawErrorText(code, "ts").hits.length;
  it.each([
    ["the error's own message", `} catch (e: any) {\n  toast.error(e.message || "No");`, 1],
    ["the body's message", `toast.error(e?.data?.message || "No");`, 1],
    ["the body's status line", `toast.error(err.data?.statusMessage || "No");`, 1],
    ["a cast error", `toast.error((e as Error).message);`, 1],
    ["a cast body", `toast.error((e as any)?.data?.message || "No");`, 1],
    ["a body cast to read later", `const x = e as { data?: { message?: string }; message?: string };`, 1],
    ["a fetch's error ref", `const words = computed(() => error.value?.message);`, 1],
    ["an oddly named caught error", `} catch (boom) {\n  problem.value = boom.message;`, 1],
    ["the helper", `toast.error(failureReason(e, "No"));`, 0],
    ["a success body", `toast.success(res.message);`, 0],
    ["a property that happens to be called error", `text: props.error.message`, 0],
    ["a developer's log", `console.error("[x]", e?.data?.message || e?.message);`, 0],
    ["words already read", `const err = spaceErrorOf(e, "No");\ntoast.error(err.message);`, 0],
    ["a raw error rebound after one", `const err = spaceErrorOf(e, "No");\n} catch (err) {\ntoast.error(err.message);`, 1],
  ])("%s", (_name, code, n) => {
    expect(count(code)).toBe(n);
  });
  it("reads a template", () => {
    expect(findRawErrorText(`<template>\n<p>{{ error.statusMessage || error.message }}</p>\n</template>`, "vue").hits).toHaveLength(1);
  });
  it("honours allow-raw-error", () => {
    const r = findRawErrorText(`// allow-raw-error: a developer's page\nx.value = err.message;`, "ts");
    expect(r.hits).toHaveLength(0);
    expect(r.allowed).toBe(1);
  });
});

describe("ai-marks", () => {
  const urls = ["/api/ai/chat", "/api/governing/pages/[id]/ocr", "/api/governing/documents/[id]/suggest-flags"];
  const ctx = aiMarkContext(urls);
  const comp = "app/components/X.vue";

  it("reads a route's URL off its file, and whether it calls a model", () => {
    expect(serverRouteUrl("core/server/api/ai/chat.post.ts")).toBe("/api/ai/chat");
    expect(serverRouteUrl("core/server/api/org/items/index.get.ts")).toBe("/api/org/items");
    expect(serverRouteUrl("core/server/api/governing/pages/[id]/ocr.post.ts")).toBe("/api/governing/pages/[id]/ocr");
    expect(serverRouteUrl("app/components/X.vue")).toBeNull();
    expect(callsModel("const llm = getLlmProvider();")).toBe(true);
    expect(callsModel("// getLlmProvider()")).toBe(false);
  });

  it("matches a route's URL whole, with a template hole for a dynamic part, and its fixed tail", () => {
    const { route, tail } = aiRouteMatchers("/api/governing/pages/[id]/ocr");
    expect(route.test("`/api/governing/pages/${encodeURIComponent(pageId)}/ocr`")).toBe(true);
    expect(route.test('"/api/governing/pages/abc/ocr"')).toBe(true);
    expect(route.test('"/api/governing/pages/abc/ocr-text"')).toBe(false);
    expect(tail?.test('documentUrl(id, "/ocr")')).toBe(true);
    expect(tail?.test('"/ocr-text"')).toBe(false);
    expect(aiRouteMatchers("/api/ai/chat").tail).toBeNull();
    expect(aiRouteMatchers("/api/ai/chat").route.test('fetch("/api/ai/chat", {')).toBe(true);
    expect(aiRouteMatchers("/api/ai/chat").route.test('"/api/ai/chat-history"')).toBe(false);
  });

  it("flags a component that names a model route without the mark", () => {
    const src = '<script setup>\nconst r = await fetch("/api/ai/chat", { method: "POST" });\n</script>\n<template><AppButton /></template>';
    const found = findUnmarkedAiCall(src, comp, ctx);
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0]?.line).toBe(2);
  });

  it("passes the mark, a reasoned marker, and a route named only in a comment", () => {
    const call = '<script setup>\nawait $fetch("/api/ai/chat");\n</script>';
    expect(findUnmarkedAiCall(`${call}\n<template><AiSpendMark /></template>`, comp, ctx).hits).toHaveLength(0);
    expect(findUnmarkedAiCall(`<!-- allow-ai-mark: the button is in the child -->\n${call}`, comp, ctx)).toEqual({ hits: [], allowed: 1 });
    expect(findUnmarkedAiCall(`<!-- allow-ai-mark: -->\n${call}`, comp, ctx).hits).toHaveLength(1);
    expect(findUnmarkedAiCall('<script setup>\n// "/api/ai/chat"\n</script>', comp, ctx).hits).toHaveLength(0);
    // The free mark does not stand in for the paid one.
    expect(findUnmarkedAiCall(`${call}\n<template><AiFreeMark /></template>`, comp, ctx).hits).toHaveLength(1);
  });

  it("follows a call through a composable, to a fixed point", () => {
    const composable = [
      "export function useThing() {",
      "  async function ask(q) {",
      '    return fetch("/api/ai/chat", { body: q });',
      "  }",
      "  const other = () => 1;",
      "  return { ask, other };",
      "}",
    ].join("\n");
    const wrappers = aiWrappersIn(composable, ctx);
    expect(wrappers).toEqual([{ use: "useThing", name: "ask" }]);

    const deeper = aiMarkContext(urls, [...ctx.wrappers, ...wrappers]);
    const second = [
      "export function useOuter() {",
      "  const { ask } = useThing();",
      "  const run = (q) => ask(q);",
      "  return { run };",
      "}",
    ].join("\n");
    expect(aiWrappersIn(second, deeper)).toEqual([{ use: "useOuter", name: "run" }]);

    const view = (body: string) => `<script setup>\nconst { ask, other } = useThing();\n${body}\n</script>`;
    expect(findUnmarkedAiCall(view("await ask('hi');"), comp, deeper).hits).toHaveLength(1);
    expect(findUnmarkedAiCall(view("other();"), comp, deeper).hits).toHaveLength(0);
    // Calling `ask` from some other composable is not this one.
    expect(findUnmarkedAiCall("<script setup>\nawait ask('hi');\n</script>", comp, deeper).hits).toHaveLength(0);
  });

  it("follows an arrow function that builds a route's fixed tail", () => {
    const docs = [
      "export function useDocs() {",
      "  const suggestFlags = (id) =>",
      '    post(documentUrl(id, "/suggest-flags"));',
      "  return { suggestFlags };",
      "}",
    ].join("\n");
    expect(aiWrappersIn(docs, ctx)).toEqual([{ use: "useDocs", name: "suggestFlags" }]);
  });

  it("reads the assistant's front door as a call, by name and by alias", () => {
    expect(findUnmarkedAiCall("<script setup>\nconst { openWith } = useAiAssistant();\nopenWith('hi');\n</script>", comp, ctx).hits).toHaveLength(1);
    // Opening it without a prompt sends nothing.
    expect(findUnmarkedAiCall("<script setup>\nconst { open } = useAiAssistant();\nopen();\n</script>", comp, ctx).hits).toHaveLength(0);
    // Another composable's openWith is not the assistant's.
    expect(findUnmarkedAiCall("<script setup>\nconst s = useSpotlight();\ns.openWith('new ');\n</script>", comp, ctx).hits).toHaveLength(0);
    const layer = ["export function useLayer() {", "  const { openWith } = useAiAssistant();", "  return {", "    ask: openWith,", "  };", "}"].join("\n");
    expect(aiWrappersIn(layer, ctx)).toEqual([{ use: "useLayer", name: "ask" }]);
  });

  it("stands a wrapper its module does not return for the whole composable", () => {
    const batch = [
      "export function useBatch() {",
      "  async function one() {",
      '    await $fetch("/api/ai/chat");',
      "  }",
      "  const go = () => one();",
      "  return { go };",
      "}",
    ].join("\n");
    // `one` is not handed back as itself, so any `useBatch(` counts.
    expect(aiWrappersIn(batch, ctx)).toEqual([{ use: "useBatch", name: null }]);
  });
});

describe("findCustomAssetSizes", () => {
  const keys = (src: string, kind: "vue" | "ts" = "ts") => findCustomAssetSizes(src, kind).hits.map((h) => h.key);

  it("flags a size, crop, quality or image format spelled out in an asset URL", () => {
    expect(keys("const u = `${base}/assets/${id}?width=200&format=png`;")).toEqual(["size"]);
    expect(keys("const u = `${url}?fit=cover`;")).toEqual(["size"]);
    expect(keys("const u = `/api/directus/assets/${id}?format=webp`;")).toEqual(["format"]);
    expect(keys('const u = `${base}/assets/${id}?quality=80`;')).toEqual(["size"]);
  });

  it("flags a size object handed to an asset helper or read", () => {
    expect(keys('getUrl(id, { width: 40, height: 40, fit: "cover" })')).toEqual(["object"]);
    expect(keys('readAssetArrayBuffer(id, { width: 300, format: "png" })')).toEqual(["object"]);
    expect(keys('streamDirectusFile(event, id, { query: { width: 1024, format: "png" } })')).toEqual(["object"]);
    expect(keys('to.set("width", String(ASSET_PRESETS[preset]));')).toEqual(["object"]);
    expect(keys('streamDirectusFile(event, id, { query: { key: "w1280" } })')).toEqual([]);
  });

  it("flags a preset Directus doesn't define, and passes the ones it does", () => {
    expect(keys("const u = `${base}/assets/${id}?key=small`;")).toEqual(["preset"]);
    expect(keys("const u = `${base}/assets/${id}?key=thumb-sm`;")).toEqual([]);
    expect(keys("const u = `${base}/assets/${id}?key=${preset}`;")).toEqual([]);
  });

  it("passes presets, other formats, other services and comments", () => {
    expect(keys('getUrl(id, "thumb-sm")')).toEqual([]);
    expect(keys("const u = `/api/email/preview?format=mjml`;")).toEqual([]);
    expect(keys("const u = `https://ui-avatars.com/api/?name=${n}&background=e2e8f0`;")).toEqual([]);
    expect(keys("// was ?width=200&format=png")).toEqual([]);
    expect(keys('<img :src="`${f.url}?key=thumb-md`" />', "vue")).toEqual([]);
  });

  it("honours allow-asset-size", () => {
    const r = findCustomAssetSizes("// allow-asset-size: a map tile server\nconst u = `/tiles/${z}?width=256`;", "ts");
    expect(r.hits).toEqual([]);
    expect(r.allowed).toBe(1);
  });
});
