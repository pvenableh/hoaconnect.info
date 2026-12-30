import { describe, expect, it } from "vitest";
import { emptyLinks, imagesWithoutAlt, preflightAllows, runPreflight } from "#core/shared/email/preflight";

const ids = (input: Parameters<typeof runPreflight>[0]) => runPreflight(input).map((i) => i.id);

describe("runPreflight", () => {
  it("says nothing about an email that is fine", () => {
    expect(
      runPreflight({
        subject: "Tuesday news",
        previewText: "Three things",
        html: '<a href="https://x.test">x</a><img src="a.png" alt="A chart">',
        audience: 40,
        testSent: true,
        addressCounts: { invalid: 3, risky: 0, unknown: 0 },
        leftOut: ["invalid"],
      })
    ).toEqual([]);
  });

  it("skips what the caller does not know yet", () => {
    expect(runPreflight({})).toEqual([]);
    expect(runPreflight({ audience: null, addressCounts: null, testSent: null })).toEqual([]);
  });

  it("blocks on no subject, an empty email, nobody to send to, too-long preview text", () => {
    const items = runPreflight({ subject: "  ", html: " ", audience: 0, previewText: "x".repeat(256) });
    expect(items.map((i) => i.id).sort()).toEqual(["audience", "html", "preview-long", "subject"]);
    expect(items.every((i) => i.level === "block")).toBe(true);
  });

  it("warns on a long subject, notes an empty preview text, and skips a campaign email’s fixed one", () => {
    expect(ids({ subject: "x".repeat(71), previewText: "" })).toEqual(["subject-long", "preview-empty"]);
    expect(ids({ previewText: "", previewTextFixed: true })).toEqual([]);
  });

  it("warns on blank and foreign merge tags", () => {
    const items = runPreflight({
      blankTags: [{ tag: "{{first_name}}", missing: 1200, total: 4000 }],
      foreignTags: ["*|FNAME|*"],
    });

    expect(items[0]!.label).toBe("{{first_name}} is blank for 1,200 of 4,000");
    expect(items[0]!.detail).toContain("{{first_name|there}}");
    expect(items[1]!.id).toBe("foreign-tags");
  });

  it("warns on checked addresses that are still in, and not on the ones left out", () => {
    expect(ids({ addressCounts: { invalid: 4, risky: 9, unknown: 2 }, leftOut: ["invalid"] })).toEqual([
      "addresses:risky",
      "addresses:unknown",
    ]);
  });

  it("warns when no test was sent, only when told so", () => {
    expect(ids({ testSent: false })).toEqual(["test"]);
    expect(ids({ testSent: true })).toEqual([]);
  });

  it("lists blocks before warnings", () => {
    const items = runPreflight({ testSent: false, subject: "" });
    expect(items.map((i) => i.level)).toEqual(["block", "warn"]);
  });
});

describe("html checks", () => {
  it("counts links with no address", () => {
    expect(emptyLinks('<a href="#">a</a><a href="">b</a><a>c</a><a href="javascript:x()">d</a>')).toBe(4);
    expect(emptyLinks('<a href="https://x.test">a</a><a href="{{web_view_url}}">b</a>')).toBe(0);
    expect(emptyLinks("<a class='b' href='#'>a</a>")).toBe(1);
  });

  it("counts images with no alt, but not 1-pixel spacers", () => {
    expect(imagesWithoutAlt('<img src="a"><img src="b" alt=""><img src="c" alt="  ">')).toBe(3);
    expect(imagesWithoutAlt('<img src="a" alt="ok"><img src="s" width="1" height="1">')).toBe(0);
  });
});

describe("preflightAllows", () => {
  it("lets a clean email go", () => {
    expect(preflightAllows([], new Set())).toBe(true);
  });

  it("needs every warning ticked", () => {
    const items = runPreflight({ testSent: false, subject: "x".repeat(80) });
    expect(items).toHaveLength(2);
    expect(preflightAllows(items, new Set())).toBe(false);
    expect(preflightAllows(items, new Set([items[0]!.key]))).toBe(false);
    expect(preflightAllows(items, new Set(items.map((i) => i.key)))).toBe(true);
  });

  it("does not ask for a tick on a note", () => {
    const items = runPreflight({ previewText: "" });
    expect(items.map((i) => i.level)).toEqual(["note"]);
    expect(preflightAllows(items, new Set())).toBe(true);
  });

  it("never lets a block through, ticked or not", () => {
    const items = runPreflight({ subject: "" });
    expect(preflightAllows(items, new Set(items.map((i) => i.key)))).toBe(false);
  });

  it("does not count a tick on an old problem for a changed one", () => {
    const before = runPreflight({ subject: "x".repeat(80) });
    const after = runPreflight({ subject: "x".repeat(90) });
    expect(preflightAllows(after, new Set(before.map((i) => i.key)))).toBe(false);
  });
});
