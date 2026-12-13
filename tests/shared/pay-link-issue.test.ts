// planPayLinks (docs/spec-pay-link.md §2.4, §2.7): a reused link sent again
// counts the send; staff copying a link is not a send.
import { describe, expect, it } from "vitest";
import { planPayLinks, type PayLinkSource } from "#core/shared/billing/pay-link-issue";
import { payLinkKeys } from "#core/shared/billing/pay-link-token";

const KEY = payLinkKeys(Buffer.alloc(48, 7).toString("base64"))[0]!;
const ORG = "11111111-1111-4111-8111-111111111111";
const [A, B] = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
const LINK = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-12-13T12:00:00.000Z");

const plan = (source: PayLinkSource, sent_count: unknown = 2) =>
  planPayLinks({
    orgId: ORG,
    memberIds: [A, B],
    eligible: new Set([A, B]),
    live: [{ id: LINK, member: A, expires_at: "2027-02-05T00:00:00.000Z", sent_count }],
    key: KEY,
    origin: "https://app.test",
    source,
    now: NOW,
  });

describe("planPayLinks", () => {
  it.each(["email", "statement", "letter"] as const)("a %s reusing a live link counts one more send", (source) => {
    const { rows, bumps } = plan(source);
    expect(bumps).toEqual([{ id: LINK, sent_count: 3 }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ member: B, sent_count: 1, source });
  });

  it("staff copying a link is not a send", () => {
    const { rows, bumps } = plan("staff");
    expect(bumps).toEqual([]);
    expect(rows[0]).toMatchObject({ member: B, sent_count: 0 });
  });

  it("a row with no count yet counts from zero", () => {
    expect(plan("email", null).bumps).toEqual([{ id: LINK, sent_count: 1 }]);
  });
});
