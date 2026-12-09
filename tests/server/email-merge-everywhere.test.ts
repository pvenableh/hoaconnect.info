/**
 * E2: the greeting merges with the same values as the body, one fallback,
 * the preview/test sample values, and the header line tokens.
 */
import { describe, expect, it } from "vitest";
import { mergeGreeting, buildEmailText } from "#core/server/utils/email-templates-mjml";
import { applyHeaderTextTokens } from "#core/server/utils/email-branding";
import { SAMPLE_MERGE_VALUES, applyMergeFields } from "#core/server/utils/email-merge";
import { renderMessage, type RenderContext } from "#core/server/utils/email-send-render";

describe("mergeGreeting", () => {
  it("turns a tagless greeting into '<greeting> {{first_name}},'", () => {
    expect(mergeGreeting("Hello", { first_name: "Jordan" })).toBe("Hello Jordan,");
  });
  it("treats a greeting that already ends in , : ! or . as complete (P4)", () => {
    expect(mergeGreeting("Hello,", { first_name: "Jordan" })).toBe("Hello,");
    expect(mergeGreeting("Hello Lenox Residents,", { first_name: "Jordan" })).toBe("Hello Lenox Residents,");
    expect(mergeGreeting("Dear neighbors:", { first_name: "Jordan" })).toBe("Dear neighbors:");
    expect(mergeGreeting("Welcome!", { first_name: "Jordan" })).toBe("Welcome!");
    expect(mergeGreeting("Good morning.", { first_name: "Jordan" })).toBe("Good morning.");
    expect(mergeGreeting("Hi {{first_name}}!", { first_name: "Jordan" })).toBe("Hi Jordan!");
  });
  it("merges a greeting that has tags, with no name appended", () => {
    expect(mergeGreeting("Hi {{first_name}},", { first_name: "Jordan" })).toBe("Hi Jordan,");
    expect(mergeGreeting("Dear {{full_name}}", { full_name: "Jordan Rivera" })).toBe("Dear Jordan Rivera");
  });
  it("uses the one registry fallback, not 'Resident' or '<org> resident'", () => {
    expect(mergeGreeting("Hello", {})).toBe("Hello neighbor,");
    expect(mergeGreeting("Hello {{first_name}},", { first_name: "" })).toBe("Hello neighbor,");
    expect(mergeGreeting("Hello {{first_name|friend}},", {})).toBe("Hello friend,");
  });
});

describe("greeting and body agree", () => {
  const org: any = { id: "o1", name: "Oak HOA" };
  it("text version merges greeting and body with the same values", () => {
    const sample = SAMPLE_MERGE_VALUES(org);
    const text = buildEmailText({
      organization: org,
      subject: "s",
      content: applyMergeFields("<p>Hi {{first_name}}</p>", sample),
      emailType: "basic",
      greeting: "Hello",
      directusUrl: "http://x",
      mergeValues: sample,
    } as any);
    expect(text).toContain("Hello Jordan,");
    expect(text).not.toContain("Test Recipient");
  });
});

describe("renderMessage greeting", () => {
  const base: any = {
    emailId: "1",
    organizationId: "o1",
    org: { id: "o1", name: "Oak HOA", settings: {} },
    subject: "Hi {{first_name}}",
    content: "<p>Hi {{first_name}}</p>",
    emailType: "basic",
    greeting: "Hello",
    salutation: "",
    includeBoardFooter: false,
    boardMembers: [],
    attachments: [],
    branding: { headerText: null, footerImage: null, homepageUrl: null },
    sender: { fromName: "n", fromAddress: "a@b.co" },
    directusUrl: "http://x",
    appUrl: "http://y",
    webViewUrl: "http://y/v",
    contentMode: "visual",
    emailClass: "community",
    mailingAddress: "1 Main St",
  };
  const target = (first: string) => ({ toEmail: "a@b.co", fields: { first_name: first, unit_number: "" }, toName: first });

  it("merges the greeting like the body, in html and text", () => {
    const m = renderMessage(base as RenderContext, target("Jordan") as any, null);
    expect(m.html).toContain("Hello Jordan,");
    expect(m.html).toContain("Hi Jordan");
    expect(m.text).toContain("Hello Jordan,");
  });
  it("falls back to 'neighbor' when the name is empty", () => {
    const m = renderMessage(base as RenderContext, target("") as any, null);
    expect(m.html).toContain("Hello neighbor,");
    expect(m.html).not.toMatch(/Resident|resident/);
  });
});

describe("preview sample values", () => {
  it("merge body and subject in every content mode input", () => {
    const s = SAMPLE_MERGE_VALUES({ name: "Oak HOA" } as any);
    expect(applyMergeFields("Hi {{first_name}} in {{unit}}", s)).toBe("Hi Jordan in 12B");
    expect(applyMergeFields("<mj-text>{{first_name}}</mj-text>", s)).toBe("<mj-text>Jordan</mj-text>");
  });
});

describe("header line tokens", () => {
  it("accepts {{org_name}} and {{org_legal_name}}", () => {
    expect(applyHeaderTextTokens("From {{org_name}} ({{ org_legal_name }})", "Oak", "Oak Inc.")).toBe("From Oak (Oak Inc.)");
  });
  it("still accepts {name} and {legal_name}, legal falling back to the name", () => {
    expect(applyHeaderTextTokens("{name} / {legal_name}", "Oak", null)).toBe("Oak / Oak");
  });
});
