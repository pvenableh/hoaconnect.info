/** What a send would get wrong in its merge tags (core/shared/email/merge-check.ts). */
import { describe, expect, it } from "vitest";
import { checkMergeTags, checkableHtml } from "#core/shared/email/merge-check";
import { emptyLinks, imagesWithoutAlt } from "#core/shared/email/preflight";

const recipients = [
  { id: "a", values: { first_name: "Ana", unit: "1A", vehicle: "" } },
  { id: "b", values: { first_name: "", unit: "  ", vehicle: "" } },
];
const check = (merged: string[], literal: string[] = []) => checkMergeTags({ merged, literal, recipients });

describe("checkMergeTags", () => {
  it("names the recipients a bare tag is blank for, worst first", () => {
    expect(check(["Unit {{unit}}", "<p>{{ Vehicle }}</p>"]).blanks).toEqual([
      { tag: "{{vehicle}}", missing: ["a", "b"] },
      { tag: "{{unit}}", missing: ["b"] },
    ]);
  });

  it("says nothing about a tag with a fallback, its own or the registry's", () => {
    expect(check(['{{first_name}} {{unit|your home}} {{vehicle|""}}']).blanks).toEqual([]);
  });

  it("still warns when one use has a fallback and another has none", () => {
    expect(check(["{{unit|your home}} {{unit}}"]).blanks.map((b) => b.tag)).toEqual(["{{unit}}"]);
  });

  it("lists what prints as written: unknown, broken and other services' tags", () => {
    expect(check(["{{frist_name}} {{first name}} {{<strong>unit</strong>}} {{unit} *|FNAME|* {firstname} %%First%%"]).foreign).toEqual([
      "{{frist_name}}",
      "{{first name}}",
      "{{unit}}",
      "{{unit}",
      "*|FNAME|*",
      "{firstname}",
      "%%First%%",
    ]);
  });

  it("a known tag in the sign-off prints as written, because the send does not merge it", () => {
    expect(check(["Hi {{first_name}}"], ["Thanks, {{org_name}}"])).toEqual({ blanks: [], foreign: ["{{org_name}}"] });
  });

  it("does not read styles as tags", () => {
    expect(check(["<mj-style>.a{color}</mj-style><!-- {{nope}} --><p>Hi</p>"]).foreign).toEqual([]);
  });
});

describe("checkableHtml", () => {
  it("reads MJML buttons and images, and not the defaults in its head", () => {
    const html = checkableHtml(
      '<mjml><mj-head><mj-attributes><mj-button color="red" /></mj-attributes></mj-head><mj-body><mj-button href="#">Pay</mj-button><mj-image src="a.png" /></mj-body></mjml>',
      "mjml"
    );
    expect(emptyLinks(html)).toBe(1);
    expect(imagesWithoutAlt(html)).toBe(1);
  });

  it("an editor's empty paragraph is empty; a picture on its own is not", () => {
    expect(checkableHtml("<p></p><p>&nbsp;</p>", "visual")).toBe("");
    expect(checkableHtml("<mjml><mj-body></mj-body></mjml>", "mjml")).toBe("");
    expect(checkableHtml('<img src="a.png">', "visual")).not.toBe("");
  });
});
