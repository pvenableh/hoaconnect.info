/**
 * Bank feed, bank settings and QuickBooks on a phone (docs/plan-ux-rollout.md
 * 2.8, W12.2): below 768 px each renders a read-only AppDeskOnly view from the
 * data it already loads; the matching, setup and mapping UI stays at the desk.
 * Source-level checks: the branch is template-only, so no money logic moves.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
const template = (src: string) => src.slice(src.indexOf("<template>"));

/** The template text from `start` up to the closing </AppDeskOnly>. */
function deskOnlyBlock(src: string): string {
  const t = template(src);
  const i = t.indexOf("<AppDeskOnly");
  const j = t.indexOf("</AppDeskOnly>", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return t.slice(i, j);
}

const files = {
  feed: read("app/components/Bank/BankFeed.vue"),
  settings: read("app/components/Bank/BankSettings.vue"),
  qbo: read("app/components/QuickBooks/QuickBooksSettings.vue"),
};

describe("phone branch uses usePhoneLayout, never useMediaQuery", () => {
  for (const [name, src] of Object.entries(files)) {
    it(name, () => {
      expect(src).toMatch(/const phone = usePhoneLayout\(\);/);
      expect(src).not.toMatch(/useMediaQuery/);
      expect(template(src)).toMatch(/<AppDeskOnly v-else-if="[^"]*phone"/);
      // The page header stays visible on both layouts.
      expect(template(src).indexOf("<AppPageHeader")).toBeLessThan(template(src).indexOf("<AppDeskOnly"));
    });
  }
});

describe("BankFeed", () => {
  const block = deskOnlyBlock(files.feed);
  it("phone: balances and the unmatched count, read-only", () => {
    expect(block).toContain('label="Match transactions on a computer"');
    expect(block).toContain('<BankBalanceAmount v-else :amount="a.balance_current" />');
    expect(block).toContain("unmatchedLoaded");
    expect(block).not.toMatch(/@click|@select|<BankMatches|<select/);
  });
  it("phone: Ready to Record and Payouts to Confirm are in the slot (spec-payments-desk §9, D-31)", () => {
    expect(block).toContain("<BankReadyToRecord");
    expect(block).toContain('@record="recordAsPayment"');
    expect(block).toContain("<BankPayoutsToConfirm");
    expect(read("app/components/Bank/ReadyToRecord.vue")).toContain("Record as Payment");
    expect(read("app/components/Bank/PayoutMatch.vue")).toContain("Confirm Match");
  });
  it("desk: matches, feed and filters after the phone branch", () => {
    const t = template(files.feed);
    const end = t.indexOf("</AppDeskOnly>");
    for (const s of ["<BankMatches", 'data-testid="bank-feed"', "<BankPaymentNames", "<BankPartySheet"]) expect(t.indexOf(s)).toBeGreaterThan(end);
  });
});

describe("BankSettings", () => {
  const block = deskOnlyBlock(files.settings);
  it("phone: connection status and accounts, no setup controls", () => {
    expect(block).toContain('label="Set up bank accounts on a computer"');
    expect(block).toContain("STATUS[c.status ?? 'active']");
    expect(block).not.toMatch(/@click|@select|AppSwitch|FundsFundSelect|@update/);
  });
  it("desk: Connect only off the phone; switches and fund select after the branch", () => {
    expect(files.settings).toContain('<template v-if="!off && !error && selectedOrgId && !phone">');
    const t = template(files.settings);
    const end = t.indexOf("</AppDeskOnly>");
    for (const s of ["<AppSwitch", "<FundsFundSelect", "disconnect(c)"]) expect(t.indexOf(s)).toBeGreaterThan(end);
  });
});

describe("QuickBooksSettings", () => {
  const block = deskOnlyBlock(files.qbo);
  it("phone: connection status, last sync and errors, read-only", () => {
    expect(block).toContain('label="Manage QuickBooks on a computer"');
    expect(block).toContain("LINK_STATUS[link.status]");
    expect(block).toContain("qbo.lastRun?.at");
    expect(block).toContain("link?.lastError");
    expect(block).not.toMatch(/@click|connect\(|disconnect|<AppTabLine/);
  });
  it("desk: tabs, mapping tables and connect/disconnect after the branch", () => {
    const t = template(files.qbo);
    const end = t.indexOf("</AppDeskOnly>");
    for (const s of ["<AppTabLine", "<QuickBooksCustomerMatching", "<QuickBooksFundMapping", 'data-testid="qbo-connect"', 'data-testid="qbo-disconnect"']) {
      expect(t.indexOf(s)).toBeGreaterThan(end);
    }
  });
});
