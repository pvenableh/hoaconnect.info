import { describe, expect, it } from "vitest";
import { findStaticEyebrows } from "../../scripts/lib/audit-matchers";

const vue = (tpl: string) => `<script setup lang="ts"></script>\n<template>\n${tpl}\n</template>\n`;

describe("findStaticEyebrows", () => {
  it.each([
    ["a static eyebrow on AppPageHeader", `<AppPageHeader eyebrow="Records" title="Documents" />`, 1, 0],
    ["a static eyebrow on a multi-line header", `<AppPageHeader\n  eyebrow="Reporting"\n  title="Activity"\n/>`, 1, 0],
    ["a static eyebrow on AdminSectionHub", `<AdminSectionHub eyebrow="Admin" title="Setup" />`, 1, 0],
    ["no eyebrow (the registry names the hub)", `<AppPageHeader title="Units" />`, 0, 0],
    ["a bound eyebrow names something specific", `<AppPageHeader :eyebrow="doc.kind" title="Bylaws" />`, 0, 0],
    ["v-bind shorthand is not static", `<AppPageHeader v-bind:eyebrow="x" title="T" />`, 0, 0],
    ["tagged with a reason above", `<!-- allow-page-eyebrow: outside any community -->\n<AppPageHeader eyebrow="Your account" title="Account" />`, 0, 1],
    ["a tag without a reason does not count", `<!-- allow-page-eyebrow: -->\n<AppPageHeader eyebrow="Your account" title="Account" />`, 1, 0],
    ["a commented-out header is not a page header", `<!-- <AppPageHeader eyebrow="Old" title="T" /> -->`, 0, 0],
    ["another component's eyebrow is not checked", `<AppSection eyebrow="Recent" />`, 0, 0],
  ])("%s", (_name, tpl, hits, allowed) => {
    const r = findStaticEyebrows(vue(tpl));
    expect(r.hits.length).toBe(hits);
    expect(r.allowed).toBe(allowed);
  });
});
