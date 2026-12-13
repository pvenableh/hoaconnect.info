/**
 * OUTBOUND_EMAIL_ONLY_TO holds every send, not only organization email:
 * while it is set, sendEmail and sendBulkEmail reach named inboxes only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ send: vi.fn(), setApiKey: vi.fn(), setTimeout: vi.fn() }));
vi.mock("@sendgrid/mail", () => ({ default: { send: h.send, setApiKey: h.setApiKey, setTimeout: h.setTimeout } }));
vi.stubGlobal("useRuntimeConfig", () => ({ sendgridApiKey: "SG.test", public: { fromEmail: "no-reply@app.test" } }));

const sg = await import("#core/server/utils/sendgrid");

beforeEach(() => {
  h.send.mockReset();
  h.send.mockResolvedValue([{ headers: {} }]);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("the outbound allow-list", () => {
  it("holds a one-off email to an address not on the list", async () => {
    vi.stubEnv("OUTBOUND_EMAIL_ONLY_TO", "peter@example.test");
    await sg.sendEmail({ to: "owner@elsewhere.test", subject: "Hi", text: "x" });
    expect(h.send).not.toHaveBeenCalled();
    await sg.sendEmail({ to: "Peter@Example.test", subject: "Hi", text: "x" });
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("drops bulk recipients not on the list and sends to the rest", async () => {
    vi.stubEnv("OUTBOUND_EMAIL_ONLY_TO", "@example.test");
    const res = await sg.sendBulkEmail({
      recipients: [{ email: "a@example.test" }, { email: "b@elsewhere.test" }],
      subject: "News",
      html: "<p>x</p>",
      text: "x",
    });
    expect(h.send).toHaveBeenCalledTimes(1);
    const msg = h.send.mock.calls[0]![0];
    expect(msg.personalizations.map((p: { to: Array<{ email: string }> }) => p.to[0]!.email)).toEqual(["a@example.test"]);
    expect(res.success).toEqual(["a@example.test"]);
  });

  it("sends nothing in bulk when no recipient is on the list", async () => {
    vi.stubEnv("OUTBOUND_EMAIL_ONLY_TO", "peter@example.test");
    const res = await sg.sendBulkEmail({ recipients: [{ email: "b@elsewhere.test" }], subject: "News", html: "x", text: "x" });
    expect(h.send).not.toHaveBeenCalled();
    expect(res).toEqual({ success: [], failed: [] });
  });

  it("changes nothing when unset", async () => {
    vi.stubEnv("OUTBOUND_EMAIL_ONLY_TO", "");
    await sg.sendEmail({ to: "owner@elsewhere.test", subject: "Hi", text: "x" });
    expect(h.send).toHaveBeenCalledTimes(1);
  });
});
