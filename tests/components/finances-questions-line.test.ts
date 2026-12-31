/**
 * The line on Finances (docs/spec-past-books.md §14.5): the board view only,
 * and nothing while loading, at zero or on a failed read.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, onMounted, ref, watch } from "vue";
import QuestionsLine from "~/components/Finances/QuestionsLine.vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/acme${p}` }));
/** A plain function: a `vi.fn` that rejects is reported though the component catches it. */
let answer: () => Promise<unknown> = async () => ({ waiting: [] });
let reads = 0;
vi.stubGlobal("$fetch", () => {
  reads++;
  return answer();
});

const show = async (board = true) => {
  const w = mount(QuestionsLine, {
    props: { orgId: "org-1", board },
    global: { stubs: { NuxtLink: { props: ["to"], template: '<a :href="to"><slot /></a>' }, Icon: true } },
  });
  await flushPromises();
  return w;
};

describe("the finance questions line", () => {
  beforeEach(() => (reads = 0));

  it("counts what waits and opens Past Years", async () => {
    answer = async () => ({ waiting: ["a"] });
    const one = await show();
    expect(one.get('[data-testid="questions-line"]').text()).toBe("1 finance question waits for you");
    expect(one.get("a").attributes("href")).toBe("/acme/admin/past-years");
    answer = async () => ({ waiting: ["a", "b"] });
    expect((await show()).text()).toBe("2 finance questions wait for you");
  });

  it("is absent for owners, and nothing is read for them", async () => {
    const w = await show(false);
    expect(w.find("a").exists()).toBe(false);
    expect(reads).toBe(0);
  });

  it("is absent while loading, at zero and when the read fails", async () => {
    answer = () => new Promise(() => {});
    expect((await show()).find("a").exists()).toBe(false);
    answer = async () => ({ waiting: [] });
    expect((await show()).find("a").exists()).toBe(false);
    answer = async () => {
      throw new Error("down");
    };
    expect((await show()).find("a").exists()).toBe(false);
  });
});
