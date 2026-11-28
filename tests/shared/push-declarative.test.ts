import { describe, it, expect } from "vitest";
import { buildPushPayload, declarativePushMessage } from "#core/shared/notifications/push";

const ORG = { id: "org-1", slug: "605-lincoln", name: "605 Lincoln Road" };

describe("declarativePushMessage", () => {
  it("wraps an absolute payload in the Declarative Web Push shape", () => {
    const payload = buildPushPayload({
      title: "Water shut-off Friday",
      body: "9am to noon",
      org: ORG,
      path: "/announcements",
      origin: "https://605lincoln.example.test",
      collection: "announcements",
      item: "a1",
    });
    const out = declarativePushMessage(payload);
    expect(out.web_push).toBe(8030);
    expect(out.mutable).toBe(true);
    expect(out.notification).toEqual({
      title: "Water shut-off Friday",
      body: "605 Lincoln Road · 9am to noon",
      tag: "announcements:a1",
      navigate: "https://605lincoln.example.test/605-lincoln/announcements",
    });
    // Legacy fields stay for a worker still on an older version.
    expect(out.url).toBe("https://605lincoln.example.test/605-lincoln/announcements");
    expect(out.body).toBe("9am to noon");
  });

  it("uses the community's name as the body when there is none", () => {
    const out = declarativePushMessage({ title: "Hi", body: "", url: "https://a.test/x", org: ORG });
    expect(out.notification).toEqual({ title: "Hi", body: "605 Lincoln Road", navigate: "https://a.test/x" });
  });

  it("sends the legacy shape alone when the url is relative", () => {
    const payload = buildPushPayload({ title: "Hi", body: "There", org: ORG });
    const out = declarativePushMessage(payload);
    expect(out.web_push).toBeUndefined();
    expect(out.notification).toBeUndefined();
    expect(out).toEqual(payload);
  });
});
