/**
 * A wallet belongs to one community: switching drops the old one, and a read
 * still in flight for the old community lands nowhere, so the 80% notice cannot
 * be keyed to the wrong community.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, watch, nextTick } from "vue";

let release: Record<string, (v: any) => void>;

beforeEach(() => {
  vi.resetModules();
  release = {};
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("watch", watch);
  vi.stubGlobal("useModules", () => ({ isEnabled: () => true }));
  vi.stubGlobal("$fetch", (_url: string, opts: { query: { orgId: string } }) => new Promise((res) => (release[opts.query.orgId] = res)));
});

const wallet = (id: string) => ({ walletId: id, includedCredits: 1000, allowanceCredits: 100, periodResetsAt: "2027-01-01T00:00:00.000Z" });

describe("useAiCredits across a community switch", () => {
  it("clears the old wallet when the community changes", async () => {
    const org = ref<string | null>("a");
    const { summary, refresh } = (await import("#core/app/composables/useAiCredits")).useAiCredits(org);
    const p = refresh();
    release.a!(wallet("wa"));
    await p;
    expect(summary.value?.walletId).toBe("wa");
    org.value = "b";
    await nextTick();
    expect(summary.value).toBeNull();
  });

  it("drops a read that was still in flight for the old community", async () => {
    const org = ref<string | null>("a");
    const { summary, refresh } = (await import("#core/app/composables/useAiCredits")).useAiCredits(org);
    const slow = refresh();
    org.value = "b";
    await nextTick();
    release.a!(wallet("wa"));
    await slow;
    expect(summary.value).toBeNull();
    const fast = refresh();
    release.b!(wallet("wb"));
    await fast;
    expect(summary.value?.walletId).toBe("wb");
  });
});
