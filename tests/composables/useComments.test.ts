/**
 * Editing a comment writes only what the edit changes: a text edit (the only
 * kind CommentItem makes) leaves its attachments and mentions on the row.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useComments } from "#core/app/composables/useComments";

const update = vi.fn(async (id: string, data: Record<string, unknown>) => ({ id, ...data }));
const refresh = vi.fn(async () => {});

beforeEach(() => {
  update.mockClear();
  refresh.mockClear();
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
  vi.stubGlobal("useDirectusItems", () => ({ create: vi.fn(), update }));
  vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
  vi.stubGlobal("useRealtimeSubscription", () => ({
    data: ref([]),
    isLoading: ref(false),
    refresh,
    isConnected: ref(false),
  }));
});

const edit = async (input: Parameters<ReturnType<typeof useComments>["editComment"]>[1]) => {
  await useComments("hoa_requests", "r1").editComment("c1", input);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0]![0]).toBe("c1");
  return update.mock.calls[0]![1];
};

describe("editComment", () => {
  it("leaves attachments and mentions out of a text-only edit", async () => {
    const payload = await edit({ body: "<p>New</p>" });
    expect(Object.keys(payload).sort()).toEqual(["body", "is_edited"]);
    expect(payload).toEqual({ body: "<p>New</p>", is_edited: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("treats an undefined field as not passed", async () => {
    const payload = await edit({ body: "x", attachments: undefined, mentionedUsers: undefined });
    expect(Object.keys(payload).sort()).toEqual(["body", "is_edited"]);
  });

  it("writes the one field passed and leaves the other alone", async () => {
    expect(await edit({ body: "x", attachments: ["f1"] })).toEqual({ body: "x", attachments: ["f1"], is_edited: true });
    update.mockClear();
    expect(await edit({ body: "x", mentionedUsers: ["u2"] })).toEqual({ body: "x", mentioned_users: ["u2"], is_edited: true });
  });

  it("clears a field passed empty, stored as null like a new comment's", async () => {
    const payload = await edit({ body: "x", attachments: [], mentionedUsers: [] });
    expect(payload).toEqual({ body: "x", attachments: null, mentioned_users: null, is_edited: true });
  });
});
