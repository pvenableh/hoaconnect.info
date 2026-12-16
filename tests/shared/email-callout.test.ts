import { describe, expect, it } from "vitest";
import { CALLOUT_HEADING, calloutColor, calloutPhotoUrl, calloutToStore, emailCallout, readCallout } from "#core/shared/email/callout";
import { contrastRatio } from "#core/shared/color-contrast";

const base = { settings: null, replies: true, requestHref: "https://app.test/lenox/requests?new=request", directusUrl: "https://d.test" };

describe("the email callout", () => {
  it("is on with the default words when nothing is set", () => {
    expect(emailCallout(base)).toMatchObject({ heading: CALLOUT_HEADING, message: expect.stringContaining("Reply to this email"), photoUrl: null });
    expect(emailCallout({ ...base, settings: { email_callout: { off: true } } })).toBeNull();
  });
  it("never promises a reply the board would not get", () => {
    const noReply = emailCallout({ ...base, replies: false })!;
    expect(noReply.message).not.toMatch(/reply/i);
    expect(noReply.message).toContain(noReply.link!.text);
    expect(noReply.link!.href).toBe(base.requestHref);
    const neither = emailCallout({ ...base, replies: false, requestHref: null })!;
    expect(neither.link).toBeUndefined();
    expect(neither.message).not.toMatch(/reply|request/i);
  });
  it("an admin's words and photo win over the defaults", () => {
    const own = emailCallout({ ...base, replies: false, heroImage: "hero-id", settings: { email_callout: { heading: "Call us", message: "Any time" }, email_callout_image: { id: "own-id" } } })!;
    expect(own).toMatchObject({ heading: "Call us", message: "Any time" });
    expect(own.link).toBeUndefined();
    expect(own.photoUrl).toContain("/assets/own-id?");
    expect(emailCallout({ ...base, heroImage: "hero-id" })!.photoUrl).toContain("/assets/hero-id?");
  });
  it("keeps white words readable on any colour", () => {
    expect(calloutColor("#1e3a8a")).toBe("#1e3a8a");
    for (const c of ["#ffff00", "#ffffff", "red", null]) expect(contrastRatio(calloutColor(c), "#ffffff")!).toBeGreaterThanOrEqual(4.5);
    expect(calloutPhotoUrl("https://d.test", "x")).not.toMatch(/["'() ]/);
  });
  it("stores only what differs from the default", () => {
    expect(calloutToStore({ on: true, heading: " ", message: "" })).toBeNull();
    expect(calloutToStore({ on: false, heading: "Hi", message: "" })).toEqual({ off: true, heading: "Hi" });
    expect(readCallout("junk")).toEqual({ on: true, heading: "", message: "" });
    expect(readCallout({ heading: "a".repeat(99) }).heading).toHaveLength(60);
  });
});
