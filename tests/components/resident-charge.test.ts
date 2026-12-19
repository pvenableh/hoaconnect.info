/**
 * A resident's charge page (docs/plan-ux-rollout.md W1.2): the receipt and the
 * details are grouped label/value rows in a <dl>, the status is a dot whose
 * tone follows its words, and a grouped row with `to` is a real link.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, resolveComponent } from "vue";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedField from "../../app/components/App/GroupedField.vue";
import AppGroupedRow from "../../app/components/App/GroupedRow.vue";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.stubGlobal("resolveComponent", resolveComponent);
vi.mock("#core/shared/home/up-next", () => ({ isUpcoming: (r: { due_date?: string }, now: number) => Date.parse(r.due_date ?? "") - now > 7 * 864e5 }));

const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });
const AppEmptyState = EmptyStandIn;

describe("AppGroupedField in AppGroupedList as dl", () => {
  it("renders label and value as dt and dd, the slot replacing the value", () => {
    const w = mount(
      defineComponent({
        components: { AppGroupedList, AppGroupedField },
        template: `<AppGroupedList as="dl"><AppGroupedField label="Amount" value="$250.00" strong /><AppGroupedField label="Card receipt"><a href="x">From Stripe</a></AppGroupedField></AppGroupedList>`,
      }),
      { global: { components: { AppEmptyState } } },
    );
    expect(w.find("dl.grouped-list").exists()).toBe(true);
    const dts = w.findAll("dt").map((d) => d.text());
    const dds = w.findAll("dd").map((d) => d.text());
    expect(dts).toEqual(["Amount", "Card receipt"]);
    expect(dds).toEqual(["$250.00", "From Stripe"]);
    expect(w.find("dd.grouped-field__value--strong").exists()).toBe(true);
  });
});

describe("AppGroupedRow", () => {
  it("is a link when it has `to` (it used to render an inert <nuxtlink>)", () => {
    const w = mount(AppGroupedRow, {
      props: { title: "Late fee", to: "/demo/payments/9", trailing: "$25.00", status: "bad", statusLabel: "Overdue" },
      global: { components: { NuxtLink, Icon } },
    });
    expect(w.element.tagName).toBe("A");
    expect(w.attributes("href")).toBe("/demo/payments/9");
    expect(w.find("[aria-label=Overdue]").exists()).toBe(true);
  });
  it("is a plain row without `to`", () => {
    const w = mount(AppGroupedRow, { props: { title: "Card ending 4242" }, global: { components: { NuxtLink, Icon } } });
    expect(w.element.tagName).toBe("DIV");
  });
});

describe("chargeStatusTone", () => {
  it("follows the label a member reads", async () => {
    const { chargeStatusTone } = await import("#core/app/composables/useChargesResource");
    const now = Date.parse("2026-12-11T12:00:00");
    expect(chargeStatusTone({ status: "paid", withdrawn_at: null, due_date: "2026-11-01" } as any, now)).toBe("good");
    expect(chargeStatusTone({ status: "active", withdrawn_at: null, due_date: "2026-12-01" } as any, now)).toBe("bad");
    expect(chargeStatusTone({ status: "active", withdrawn_at: null, due_date: "2026-12-11" } as any, now)).toBe("warn");
    expect(chargeStatusTone({ status: "active", withdrawn_at: null, due_date: "2027-02-01" } as any, now)).toBe("neutral");
    expect(chargeStatusTone({ status: "canceled", withdrawn_at: null, due_date: null } as any, now)).toBe("neutral");
  });
});
