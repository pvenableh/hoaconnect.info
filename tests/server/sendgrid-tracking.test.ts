/**
 * Open and click tracking (docs/email-composer-tracking-plan.md, H5): on for mail that
 * is a `hoa_emails` row, whatever its class, and never on account or transactional mail.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ send: vi.fn(), setApiKey: vi.fn(), setTimeout: vi.fn() }));
vi.mock("@sendgrid/mail", () => ({ default: { send: h.send, setApiKey: h.setApiKey, setTimeout: h.setTimeout } }));
vi.stubGlobal("useRuntimeConfig", () => ({ sendgridApiKey: "SG.test", public: { fromEmail: "no-reply@app.test" } }));
vi.stubGlobal("shouldBlockDemoEmail", async () => false);

const sg = await import("#core/server/utils/sendgrid");
const ON = { clickTracking: { enable: true, enableText: false }, openTracking: { enable: true } };
const message = { to: "a@x.test", subject: "Hi", html: "<p>x</p>", text: "x", organizationId: "org-a" };
const handed = () => h.send.mock.calls[0]![0];

beforeEach(() => {
  h.send.mockReset().mockResolvedValue([{ statusCode: 202, headers: {} }]);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("withTracking", () => {
  it("adds both in place and keeps a setting already chosen", () => {
    const m: any = { trackingSettings: { openTracking: { enable: false } } };
    expect(sg.withTracking(m)).toBe(m);
    expect(m.trackingSettings).toEqual({ ...ON, openTracking: { enable: false } });
  });
});

describe("what is tracked", () => {
  it("a community email or notice: it carries its hoa_emails id", async () => {
    await sg.sendOrganizationEmail({ ...message, customArgs: { email_id: "e1" } });
    expect(handed().trackingSettings).toEqual(ON);
  });

  it("not account or transactional mail, nor a test send", async () => {
    await sg.sendOrganizationEmail(message);
    expect(handed()).not.toHaveProperty("trackingSettings");
  });

  it("meeting papers, reminders and statements: they ask for it with `track`", async () => {
    await sg.sendOrganizationEmail({ ...message, track: true });
    expect(handed().trackingSettings).toEqual(ON);
  });

  it("`track` is off unless it is true", async () => {
    await sg.sendOrganizationEmail({ ...message, track: false });
    expect(handed()).not.toHaveProperty("trackingSettings");
  });

  it("not the launch kit's preview, which names a kit and no email", async () => {
    await sg.sendOrganizationEmail({ ...message, customArgs: { launch_kit: "k1", preview: "1" } });
    expect(handed()).not.toHaveProperty("trackingSettings");
  });

  it("not sendEmail or sendBulkEmail", async () => {
    await sg.sendEmail({ to: "a@x.test", subject: "Reset", text: "x" });
    await sg.sendBulkEmail({ recipients: [{ email: "a@x.test" }], subject: "s", html: "x", text: "x" });
    expect(h.send).toHaveBeenCalledTimes(2);
    for (const [m] of h.send.mock.calls) expect(m).not.toHaveProperty("trackingSettings");
  });
});
