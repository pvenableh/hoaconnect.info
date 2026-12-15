/**
 * The assistant's proposals, decided one by one (docs/spec-saving-state.md).
 * One shared `busyId` served every card: approving B unlocked A while A was
 * still on its way, and a second press on A could send its email twice (the
 * server refuses only once A is no longer pending).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useAiActions } from "../../core/app/composables/useAiActions";

const posts: { url: string; ok: () => void; fail: () => void }[] = [];
vi.stubGlobal("useAiAccess", () => ({ can: () => true, load: async () => {} }));
vi.stubGlobal("$fetch", (url: string, o?: any) => {
  if (o?.method !== "POST") return Promise.resolve({ actions: [], count: 0 });
  return new Promise((ok, no) => posts.push({ url, ok: () => ok({}), fail: () => no(new Error("down")) }));
});
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => void (posts.length = 0));

describe("useAiActions", () => {
  it("keeps card A busy while card B is decided and finishes", async () => {
    const a = useAiActions(ref("org1"));
    void a.approve("A");
    void a.approve("B");
    expect([a.isBusy("A"), a.isBusy("B"), a.busyId.value]).toEqual([true, true, "B"]);
    posts[1]!.ok();
    await settle();
    expect([a.isBusy("A"), a.isBusy("B"), a.busyId.value]).toEqual([true, false, "A"]);
    posts[0]!.ok();
    await settle();
    expect(a.busyId.value).toBeNull();
  });

  it("sends a proposal once however often it is pressed, and again after a failure", async () => {
    const a = useAiActions(ref("org1"));
    const first = a.approve("A").catch(() => "failed");
    void a.approve("A");
    void a.reject("A");
    expect(posts.map((p) => p.url)).toEqual(["/api/ai/actions/A/approve"]);
    posts[0]!.fail();
    expect(await first).toBe("failed");
    void a.approve("A");
    expect(posts).toHaveLength(2);
  });
});
