/**
 * The pill-budget resolver's pure parts (calm shell P2b, spec §5): what is a
 * pill, what is exempt, what a loop does, what the gate sees that the page
 * report does not.
 */
import { describe, it, expect } from "vitest";
import { isPillTag, scanSource, ownPillUseCounts } from "../../scripts/lib/pill-budget";

describe("isPillTag", () => {
  it.each([
    ["button", 'class="rounded-full px-3"', true],
    ["NuxtLink", 'class="rounded-full"', true],
    ["TabsTrigger", 'value="a"', true],
    ["Badge", "", true],
    ["span", 'class="rounded-full px-2 text-xs"', true],
    ["span", 'class="size-2 rounded-full bg-green"', false], // a dot, not a chip
    ["button", 'class="size-8 rounded-full" aria-label="Close"', false], // icon-only circle
    ["AppAvatar", 'class="rounded-full"', false],
    ["button", 'class="rounded-full rounded-md"', false], // an explicit radius wins
    ["button", 'class="rounded-lg"', false],
    // Buttons are capsules on purpose (docs/plan-glass-shapes.md): never a finding.
    ["AppButton", 'class="rounded-full"', false],
    ["ActionButton", 'class="rounded-full px-3"', false],
    ["NuxtLink", ':class="appButtonVariants()" data-x="rounded-full"', false],
  ])("%s %s → %s", (tag, attrs, want) => {
    expect(isPillTag(tag, attrs)).toBe(want);
  });
});

describe("scanSource", () => {
  const sfc = (body: string) => `<template>\n${body}\n</template>\n`;

  it("finds a site with its line, and one level of v-for as inLoop", () => {
    const s = scanSource(sfc(`<div>\n<button class="rounded-full">a</button>\n<ul><li v-for="i in 3"><button class="rounded-full">b</button></li></ul>\n</div>`));
    expect(s.sites.map((x) => [x.line, x.inLoop])).toEqual([[3, false], [4, true]]);
  });

  it("honours allow-pill within two lines, and keeps blanked comments out", () => {
    const s = scanSource(sfc(`<!-- allow-pill: a person chip -->\n<button class="rounded-full">a</button>\n<!-- <button class="rounded-full"> -->`));
    expect(s.sites).toHaveLength(1);
    expect(s.sites[0]!.allowed).toBe(true);
  });

  it("marks overlays, transient branches and desktop-hidden elements hidden, but still reports them", () => {
    const s = scanSource(
      sfc(
        `<AppBottomSheet><button class="rounded-full">in sheet</button></AppBottomSheet>\n<div v-if="loading"><button class="rounded-full">skeleton</button></div>\n<button class="rounded-full md:hidden">phone</button>\n<button class="rounded-full">shown</button>`,
      ),
    );
    expect(s.sites.map((x) => x.hidden)).toEqual([true, true, true, false]);
  });

  it("records component uses and a pill root", () => {
    const s = scanSource(sfc(`<span class="rounded-full px-2"><AppThing /></span>`));
    expect(s.rootPill).toBe(true);
    expect(s.uses.map((u) => u.name)).toEqual(["AppThing"]);
  });

  it("an own-pill component counts unless it is an icon button or has another radius", () => {
    expect(ownPillUseCounts("AppSegmentedControl", "")).toBe(true);
    expect(ownPillUseCounts("AppSegmentedControl", 'size="icon" aria-label="Close"')).toBe(false);
    expect(ownPillUseCounts("AppSegmentedControl", 'class="rounded-md"')).toBe(false);
    expect(ownPillUseCounts("AppButton", "")).toBe(false); // a button, not a pill (plan-glass-shapes)
  });
});
