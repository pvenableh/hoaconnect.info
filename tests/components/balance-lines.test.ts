/** PaymentBalanceLines (docs/spec-payments-owner.md §5A.3, §5A.7): every line, the QuickBooks labels, and each figure links. */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, resolveComponent } from "vue";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import type { OwnerBalance } from "#core/shared/money/owner-balance";

vi.stubGlobal("computed", computed);
vi.stubGlobal("resolveComponent", resolveComponent);
const BalanceLines = (await import("../../app/components/Payment/BalanceLines.vue")).default;

const balance = (over: Partial<OwnerBalance> = {}): OwnerBalance => ({
  postedCents: 0, onItsWayCents: 0, unappliedCents: 0, leftCents: 0, creditAfterCents: 0, notYetDueCents: 0, notYetDueDay: null,
  accruedInterestCents: 0, everCharged: true, asOf: { source: "app", day: "2026-12-12" }, ...over,
});
const mountIt = (b: OwnerBalance, props: Record<string, unknown> = {}) =>
  mount(BalanceLines, {
    props: { balance: b, href: "/demo/payments/account", ...props },
    slots: { default: "<p>My account</p>" },
    global: { components: { AppGroupedList }, stubs: { NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' } } },
  });

describe("PaymentBalanceLines", () => {
  it("shows all four lines at $0.00, each figure linking to its rows", () => {
    const w = mountIt(balance());
    expect(w.findAll("[data-line]").map((l) => l.text())).toEqual(["Posted balance$0.00", "On its way$0.00", "Received, not yet applied$0.00", "Left to pay$0.00"]);
    expect(w.findAll("a").map((a) => a.attributes("href"))).toEqual(Array(3).fill("/demo/payments/account"));
  });

  it("says the credit once it clears, and explains held credit unless compact", () => {
    const b = balance({ unappliedCents: 4000, onItsWayCents: 1000, creditAfterCents: 5000 });
    expect(mountIt(b).text()).toContain("$50.00 credit once your bank payment clears.");
    expect(mountIt(b).find("[data-testid=balance-help]").exists()).toBe(true);
    expect(mountIt(b, { compact: true }).find("[data-testid=balance-help]").exists()).toBe(false);
  });

  it("says as of while QuickBooks leads, and warns when stale", () => {
    const w = mountIt(balance({ asOf: { source: "quickbooks", at: "2026-12-09T10:00:00.000Z", day: "2026-12-09", stale: true, today: false } }));
    expect(w.text()).toContain("Posted as of Dec 9");
    expect(w.find("[data-note=stale]").classes()).toContain("text-warning");
  });

  it("with nothing ever charged shows only the rows under it", () => {
    const w = mountIt(balance({ everCharged: false }));
    expect(w.findAll("[data-line]")).toHaveLength(0);
    expect(w.text()).toBe("My account");
  });
});
