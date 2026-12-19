/**
 * The comment thread is the one discussion on a record (docs/plan-inbox-and-presence.md §2.1):
 * opening it marks it read, a comment arriving while it is open does too, and its header
 * carries the Following / Stop following control.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, provide, ref, watch } from "vue";
import CommentThread from "~/components/comments/CommentThread.vue";

const count = ref(2);
const fetchMock = vi.fn();
let readAnswer: Record<string, unknown>;

const Stub = (tag = "div") => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) });

const mounted: Array<{ unmount: () => void }> = [];
afterEach(() => mounted.splice(0).forEach((w) => w.unmount()));

function mountThread() {
  const w = mount(CommentThread, {
    props: { targetCollection: "hoa_projects", targetId: "p1", organizationId: "org1", isBoard: true },
    global: { components: { AppButton: defineComponent({ setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) }), Icon: Stub("i"), CommentsCommentComposer: Stub(), CommentsCommentItem: Stub() } },
  });
  mounted.push(w);
  return w;
}

beforeEach(() => {
  for (const [k, v] of Object.entries({ onMounted, provide, watch, ref, computed })) vi.stubGlobal(k, v);
  count.value = 2;
  readAnswer = { ok: true, following: true, muted: false };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => (url === "/api/org/threads/read" ? readAnswer : { ok: true }));
  vi.stubGlobal("$fetch", fetchMock);
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
  vi.stubGlobal("useSaving", () => {
    const busy = ref<string | null>(null);
    return {
      active: computed(() => !!busy.value),
      is: (k: string) => busy.value === k,
      run: async (k: string, fn: () => Promise<void>) => {
        busy.value = k;
        try {
          await fn();
        } finally {
          busy.value = null;
        }
      },
    };
  });
  vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
  vi.stubGlobal("useComments", () => ({
    comments: ref([]),
    threaded: ref([]),
    isLoading: ref(false),
    commentCount: computed(() => count.value),
  }));
});

const reads = () => fetchMock.mock.calls.filter((c) => c[0] === "/api/org/threads/read");

describe("CommentThread: my place in the thread", () => {
  it("marks the thread read when it opens, naming the record", async () => {
    mountThread();
    await flushPromises();
    expect(reads()).toHaveLength(1);
    expect(reads()[0][1]).toMatchObject({
      method: "POST",
      body: { orgId: "org1", target_collection: "hoa_projects", target_id: "p1" },
    });
  });

  it("marks it read again when a live comment arrives, and not for a comment going away", async () => {
    mountThread();
    await flushPromises();
    count.value = 3;
    await flushPromises();
    expect(reads()).toHaveLength(2);
    count.value = 2;
    await flushPromises();
    expect(reads()).toHaveLength(2);
  });

  it("shows Following with Stop following, and mutes through the follow route", async () => {
    const w = mountThread();
    await flushPromises();
    expect(w.get("[data-testid=thread-following]").text()).toBe("Following");
    const button = w.get("[data-testid=thread-follow]");
    expect(button.text()).toBe("Stop following");
    await button.trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/threads/follow", {
      method: "POST",
      body: { orgId: "org1", target_collection: "hoa_projects", target_id: "p1", muted: true },
    });
    expect(w.get("[data-testid=thread-follow]").text()).toBe("Follow");
    expect(w.find("[data-testid=thread-following]").exists()).toBe(false);
  });

  it("offers Follow on a thread I muted, and nothing when I am not in the thread", async () => {
    readAnswer = { ok: true, following: true, muted: true };
    const muted = mountThread();
    await flushPromises();
    expect(muted.get("[data-testid=thread-follow]").text()).toBe("Follow");

    readAnswer = { ok: true, following: false, muted: false };
    const outside = mountThread();
    await flushPromises();
    expect(outside.find("[data-testid=thread-follow]").exists()).toBe(false);
  });
});
