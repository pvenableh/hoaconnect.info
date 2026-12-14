// 5.3b's pieces outside the route: the per-row private hold the enqueue makes,
// the send key, and the queue's own renderer turning a row's `launch_body` into
// the message (spec-payments-onboarding §4.7).
import { describe, expect, it } from "vitest";
import { holdPrivateRows } from "#core/server/utils/email-send-enqueue";
import { deriveProgress, ZERO_COUNTS, type NewRow } from "#core/server/utils/email-send-queue";
import { buildRenderContext, FOOTER_SENTINEL, renderMessage } from "#core/server/utils/email-send-render";
import { LAUNCH_BODY_FIELD, LAUNCH_EMAIL_CONTENT, launchDedupeKey } from "#core/server/utils/launch-send";

const row = (i: number, address: string | null, status: NewRow["status"] = "queued"): NewRow => ({
  email: "e1",
  run_key: "m:1",
  kind: "member",
  position: i,
  dedupe_key: `k${i}`,
  member: `m${i}`,
  recipient_email: address,
  recipient_name: null,
  status,
  member_fields: { [LAUNCH_BODY_FIELD]: "<p>bill</p>" },
  copies: null,
});

describe("holdPrivateRows", () => {
  const rows = [row(1, "peter@example.test"), row(2, "ana@example.test"), row(3, "Luis@Lenox.example"), row(4, null, "failed")];

  it("holds every queued address not on the list as private, dropping its body", () => {
    const out = holdPrivateRows(rows, ["peter@example.test"]);
    expect(out.rows.map((r) => [r.status, r.suppressed_reason ?? null])).toEqual([
      ["queued", null],
      ["suppressed", "private"],
      ["suppressed", "private"],
      ["failed", null],
    ]);
    expect(out.rows[1]!.member_fields).toBeNull();
    expect(out).toMatchObject({ total: 1, suppressedCount: 2, held: 2 });
    expect(out.rows.map((r) => r.position)).toEqual([1, 2, 3, 4]);
  });

  it("reads @domain entries and ignores case", () => {
    expect(holdPrivateRows(rows, ["@lenox.example", "PETER@example.test".toLowerCase()]).held).toBe(1);
  });

  it("changes nothing when HOA Connect is not private", () => {
    const out = holdPrivateRows(rows, null);
    expect(out.rows).toEqual(rows);
    expect(out).toMatchObject({ total: 3, suppressedCount: 0, held: 0 });
  });
});

describe("launchDedupeKey", () => {
  it("is the kit, the household and the address, lowercased", () => {
    expect(launchDedupeKey("kit", "hh", " Ana@Example.test ")).toBe("launch:kit:hh:ana@example.test");
  });
  it("hashes an address that would overflow the column", () => {
    const key = launchDedupeKey("k".repeat(36), "h".repeat(36), `${"a".repeat(120)}@example.test`);
    expect(key.length).toBeLessThanOrEqual(160);
    expect(key).toMatch(/^launch:k+:h+:#[0-9a-f]{64}$/);
  });
});

describe("the queue's counts", () => {
  it("say why rows were held", () => {
    const p = deriveProgress({ id: "e1", status: "sent", total_recipients: 1, send_run_key: "m:1" } as any, { ...ZERO_COUNTS, sent: 1, suppressed: 9 }, { private: 9 });
    expect(p).toMatchObject({ sent: 1, suppressed: 9, suppressedBy: { private: 9 } });
    expect(deriveProgress({ id: "e1", status: "sent", total_recipients: 0, send_run_key: "m:1" } as any, { ...ZERO_COUNTS }).suppressedBy).toEqual({});
  });
});

describe("the queue renders a launch row", () => {
  it("puts the household's email in the body, with the compliance footer and no unsubscribe header", () => {
    const org = { id: "o1", name: "1033 Lenox", slug: "lenox", street_address: "1033 Lenox Ave", city: "Miami Beach", state: "FL", zip: "33139", email: "board@lenox.example", settings: null } as any;
    const ctx = buildRenderContext({
      emailId: "e1",
      org,
      emailClass: "essential",
      mailingAddress: "1033 Lenox Ave, Miami Beach, FL 33139",
      email: { subject: "How to pay your dues", content: LAUNCH_EMAIL_CONTENT, email_type: "notice", content_mode: "mjml", include_board_footer: false },
      boardMembers: [],
      attachments: [],
      config: { appUrl: "https://app.test", directusUrl: "https://d.test" },
    });
    const body = `<!doctype html><html><body><p>Dear Ana,</p><a href="https://app.test/pay/TOKEN">See Your Bill and Pay</a></body></html>`;
    const msg = renderMessage(ctx, { toEmail: "ana@example.test", fields: { [LAUNCH_BODY_FIELD]: body } }, null);
    expect(msg.to).toBe("ana@example.test");
    expect(msg.subject).toBe("How to pay your dues");
    expect(msg.html).toContain('href="https://app.test/pay/TOKEN"');
    expect(msg.html).not.toContain("{{");
    expect(msg.html).not.toContain(FOOTER_SENTINEL);
    expect(msg.text).toContain("Dear Ana");
    expect(msg.headers?.["List-Unsubscribe"]).toBeUndefined();
  });
});
