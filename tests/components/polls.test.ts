/**
 * Decisions (docs/plan-ux-rollout.md W1.5): a decision waiting on the caller's
 * vote shows `Vote`. A poll's asks the page to open the home's vote sheet; a
 * ballot's opens the decision's page, where each option asks first.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { awaitsYourVote } from "#core/shared/decisions/display";
import DecisionCard from "../../app/components/decisions/DecisionCard.vue";

const poll = (over: Record<string, any> = {}) => ({
  id: "p1",
  title: "Pool hours",
  kind: "poll",
  status: "open",
  closes_at: "2026-12-20T00:00:00Z",
  description: null,
  cover: null,
  options: [{ key: "a", label: "Later" }],
  results: { turnout: { sentence: "3 of 40 members voted" }, outcome: null },
  you: { canVote: true, refusal: null, mine: null, units: [] },
  ...over,
});
const ballot = (votedUnits: boolean[]) =>
  poll({ id: "b1", kind: "ballot", you: { canVote: true, refusal: null, mine: null, units: votedUnits.map((v, i) => ({ unitId: `u${i}`, unitNumber: `${i + 1}`, canVote: true, vote: v ? { optionId: "a" } : null, log: [] })) } });

describe("awaitsYourVote", () => {
  it("is true only for an open decision the caller may vote on and has not", () => {
    expect(awaitsYourVote(poll() as any)).toBe(true);
    expect(awaitsYourVote(poll({ you: { canVote: true, mine: { optionIds: ["a"] }, units: [] } }) as any)).toBe(false);
    expect(awaitsYourVote(poll({ status: "closed" }) as any)).toBe(false);
    expect(awaitsYourVote(poll({ you: { canVote: false, mine: null, units: [] } }) as any)).toBe(false);
    expect(awaitsYourVote(ballot([true, false]) as any)).toBe(true);
    expect(awaitsYourVote(ballot([true, true]) as any)).toBe(false);
  });
});

describe("DecisionCard", () => {
  const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });
  const AppButton = defineComponent({ props: { asChild: Boolean }, setup: (p, { slots, attrs }) => () => (p.asChild ? h("span", attrs, slots.default?.()) : h("button", attrs, slots.default?.())) });
  const Icon = defineComponent({ setup: () => () => h("i") });
  const mountIt = (decision: any) => mount(DecisionCard, { props: { decision, to: `/demo/polls/${decision.id}` }, global: { components: { NuxtLink, AppButton, Icon } } });

  it("a poll's Vote emits vote; the title links to the page", async () => {
    const w = mountIt(poll());
    expect(w.get("[data-testid=decision-card-link]").attributes("href")).toBe("/demo/polls/p1");
    await w.get("button[data-testid=decision-vote]").trigger("click");
    expect(w.emitted("vote")).toEqual([["p1"]]);
  });
  it("a ballot's Vote opens its page", () => {
    const w = mountIt(ballot([false]));
    expect(w.find("button[data-testid=decision-vote]").exists()).toBe(false);
    expect(w.get("[data-testid=decision-vote] a").attributes("href")).toBe("/demo/polls/b1");
  });
  it("no Vote once voted", () => {
    expect(mountIt(poll({ you: { canVote: true, mine: { optionIds: ["a"] }, units: [] } })).find("[data-testid=decision-vote]").exists()).toBe(false);
  });
});
