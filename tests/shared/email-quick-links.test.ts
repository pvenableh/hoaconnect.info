import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emailQuickLinks } from "#core/shared/email/quick-links";
import { isLetterPagePath } from "#core/shared/domains/redirects";

const labels = (modules: unknown) => emailQuickLinks({ slug: "oak", modules }, "https://app.test/").map((l) => l.label);

describe("the letter's icon links", () => {
  it("links each member page the community has on", () => {
    expect(labels({ requests: true, meetings: true, documents: true, payments: true })).toEqual(["Request", "Meetings", "Documents", "Payments"]);
    expect(emailQuickLinks({ slug: "oak" }, "https://app.test/")[0]!.href).toBe("https://app.test/oak/requests?new=request");
  });
  it("leaves out what is off, and payments on a records-only community", () => {
    expect(labels({ requests: false })).not.toContain("Request");
    expect(labels({ payments: true, finance_level: "records" })).not.toContain("Payments");
  });
  it("every icon it names is drawn", () => {
    for (const l of emailQuickLinks({ slug: "oak" }, "https://app.test")) for (const icon of [l.iconUrl, l.iconUrlOnDark]) expect(existsSync(`public${new URL(icon).pathname}`)).toBe(true);
  });
  it("no address, no links", () => {
    expect(emailQuickLinks({ slug: null }, "https://app.test")).toEqual([]);
    expect(emailQuickLinks({ slug: "oak" }, "")).toEqual([]);
  });
});

describe("sign-in comes back to the page a letter linked", () => {
  it("every link the letter has is one sign-in follows", () => {
    for (const l of emailQuickLinks({ slug: "oak-2" }, "https://app.test")) expect(isLetterPagePath(l.href.replace("https://app.test", ""))).toBe(true);
  });
  it("nothing else is", () => {
    for (const p of ["//evil.test/meetings", "https://evil.test/a/meetings", "/a/admin/meetings", "/a/meetings/../admin", "/a/meetings?x=1", "/a/requests?new=request&x=1", "/meetings", "/\\evil/meetings", null, ["/a/meetings"]]) expect(isLetterPagePath(p)).toBe(false);
  });
});
