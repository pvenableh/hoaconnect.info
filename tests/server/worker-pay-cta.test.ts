// The billing worker's pay links (docs/spec-pay-link.md §8.1, package 3.3):
// a link when the community may send one, `/payments` when it may not, and one
// read and one write however many households a run tells.
import { describe, expect, it, vi } from "vitest";
import { autopayNoticeAsksToPay, describePayLink, reminderButton, workerPayLinks, type WorkerPayLinksInput } from "../../scripts/lib/pay-cta";
import { runPostedNotices, type OwnerNotice } from "../../scripts/lib/owner-notices";
import { payLinkKeys, verifyPayToken } from "#core/shared/billing/pay-link-token";

const KEYS = payLinkKeys(Buffer.alloc(48, 7).toString("base64"));
const ORG = "11111111-1111-4111-8111-111111111111";
const [A, B, C] = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
const NOW = new Date("2026-12-13T12:00:00.000Z");
const PAYMENTS = "https://app.test/oak/payments";
const LIVE_ORG = { is_demo: false, modules: {}, stripe_connect_account_id: "acct_1", connect_charges_enabled: true };

function setup(over: Partial<WorkerPayLinksInput> = {}, live: any[] = []) {
  const readLinks = vi.fn(async () => live);
  const createLinks = vi.fn(async () => null);
  const bumpLinks = vi.fn(async () => null);
  const warn = vi.fn();
  const links = workerPayLinks(
    { orgId: ORG, org: LIVE_ORG, quickbooksLeads: false, eligible: new Set([A, B]), keys: KEYS, origin: "https://app.test/", dryRun: false, now: NOW, ...over },
    { readLinks, createLinks, bumpLinks, warn },
  );
  return { links, readLinks, createLinks, bumpLinks, warn };
}

const esc = (s: string) => s;

describe("workerPayLinks", () => {
  it("links every household of a run with one read and one write", async () => {
    const { links, readLinks, createLinks } = setup();
    const out = await links.for([A, B, A]);
    expect(readLinks).toHaveBeenCalledTimes(1);
    expect(createLinks).toHaveBeenCalledTimes(1);
    expect((createLinks.mock.calls[0] as any)[0]).toHaveLength(2);
    const token = out.get(A)!.url.replace("https://app.test/pay/", "");
    expect(verifyPayToken(token, KEYS, NOW)).toMatchObject({ linkId: out.get(A)!.linkId });
    expect(reminderButton(out.get(A), PAYMENTS, esc)).toContain(`href="${out.get(A)!.url}"`);
  });

  it("asks nothing again for a household already known in this run", async () => {
    const { links, readLinks, createLinks } = setup();
    const first = await links.for([A, B]);
    const again = await links.for([A]);
    expect(again.get(A)).toEqual(first.get(A));
    expect(readLinks).toHaveBeenCalledTimes(1);
    expect(createLinks).toHaveBeenCalledTimes(1);
  });

  it("reuses a live link without a new row, and counts the send (§2.7)", async () => {
    const live = [{ id: "55555555-5555-4555-8555-555555555555", member: A, expires_at: "2027-02-05T00:00:00.000Z", sent_count: 2 }];
    const { links, createLinks, bumpLinks } = setup({}, live);
    const out = await links.for([A]);
    expect(out.get(A)).toMatchObject({ linkId: live[0]!.id, isNew: false });
    expect(createLinks).not.toHaveBeenCalled();
    expect(bumpLinks).toHaveBeenCalledWith([{ id: live[0]!.id, sent_count: 3 }]);
  });

  it("a dry run counts no send", async () => {
    const live = [{ id: "55555555-5555-4555-8555-555555555555", member: A, expires_at: "2027-02-05T00:00:00.000Z", sent_count: 2 }];
    const { links, bumpLinks } = setup({ dryRun: true }, live);
    await links.for([A]);
    expect(bumpLinks).not.toHaveBeenCalled();
  });

  it("a dry run reads, writes nothing and never says the URL", async () => {
    const { links, createLinks } = setup({ dryRun: true });
    const link = (await links.for([A])).get(A)!;
    expect(createLinks).not.toHaveBeenCalled();
    expect(describePayLink(link)).toBe("a new pay link");
    expect(describePayLink(link)).not.toContain("http");
  });

  it.each([
    ["no secret", { keys: [] }],
    ["no APP_URL", { origin: "" }],
    ["a demo community", { org: { ...LIVE_ORG, is_demo: true } }],
    ["links switched off", { org: { ...LIVE_ORG, modules: { pay_links: false } } }],
    ["payments off", { org: { ...LIVE_ORG, modules: { payments: false } } }],
    ["no connected account", { org: { ...LIVE_ORG, stripe_connect_account_id: null } }],
    ["QuickBooks leads", { quickbooksLeads: true }],
  ] as Array<[string, Partial<WorkerPayLinksInput>]>)("keeps /payments with %s, without a read", async (_why, over) => {
    const { links, readLinks, createLinks } = setup(over);
    const out = await links.for([A]);
    expect(out.size).toBe(0);
    expect(readLinks).not.toHaveBeenCalled();
    expect(createLinks).not.toHaveBeenCalled();
    expect(reminderButton(out.get(A), PAYMENTS, esc)).toContain(`href="${PAYMENTS}"`);
  });

  it("gives an inactive member no link", async () => {
    const { links } = setup();
    expect((await links.for([C])).has(C)).toBe(false);
  });

  it("a failed read leaves the emails on /payments and says so", async () => {
    const { links, readLinks, warn } = setup();
    readLinks.mockRejectedValueOnce(new Error("FORBIDDEN"));
    expect((await links.for([A])).size).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("asks to pay on failed and over-limit autopay notices only", () => {
    expect(["failed_retry", "failed_stop", "over_ceiling"].every(autopayNoticeAsksToPay)).toBe(true);
    expect(["ten_day", "three_day"].some(autopayNoticeAsksToPay)).toBe(false);
  });
});

describe("new-bill notices", () => {
  it("asks for every home's link once and keeps the push on /payments", async () => {
    const sent: OwnerNotice[] = [];
    const payUrls = vi.fn(async () => new Map([[A, "https://app.test/pay/tok"]]));
    await runPostedNotices(
      {
        charges: [A, B].map((member, i) => ({ id: `c${i}`, member, unit: `u${i}`, amount: 100, amount_remaining: 100, due_date: "2027-01-01", status: "active", request_type: "monthly_dues" })),
        methods: [],
        memberIds: [A, B],
        fundNames: {},
        today: "2026-12-13",
        testMode: false,
        dryRun: false,
      },
      { send: async (_m, n) => (sent.push(n), true), stamp: async () => {}, log: () => {}, payUrls },
    );
    expect(payUrls).toHaveBeenCalledTimes(1);
    expect(sent[0]!.cta).toMatchObject({ path: "/payments", href: "https://app.test/pay/tok" });
    expect(sent[1]!.cta).not.toHaveProperty("href");
  });
});
