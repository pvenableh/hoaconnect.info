/**
 * Editing a comment writes only the fields passed: what the caller leaves out
 * stays on the row. CommentItem passes the text and the mentions in it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { mentionedUserIds, useComments } from "#core/app/composables/useComments";

const update = vi.fn(async (id: string, data: Record<string, unknown>) => ({ id, ...data }));
const refresh = vi.fn(async () => {});
const announce = vi.fn();

beforeEach(() => {
  update.mockClear();
  refresh.mockClear();
  announce.mockClear();
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
  vi.stubGlobal("useDirectusItems", () => ({ create: vi.fn(), update }));
  vi.stubGlobal("useNotifyEvent", () => ({ announce }));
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

describe("announcing an edit", () => {
  it("asks the server to tell the people mentioned, once the edit is saved", async () => {
    update.mockImplementationOnce(async (id, data) => {
      expect(announce).not.toHaveBeenCalled();
      return { id, ...data };
    });
    await edit({ body: "x", mentionedUsers: ["u2"] });
    expect(announce.mock.calls).toEqual([["hoa_comments", "c1", "update"]]);
  });

  it("says nothing for an edit with no mention", async () => {
    await edit({ body: "x", mentionedUsers: [] });
    expect(announce).not.toHaveBeenCalled();
  });
});

describe("mentionedUserIds", () => {
  it("reads the ids TipTap's Mention writes, each once, and nothing else", async () => {
    const { Editor } = await import("@tiptap/vue-3");
    const { default: StarterKit } = await import("@tiptap/starter-kit");
    const { Mention } = await import("@tiptap/extension-mention");
    const mention = (id: string) => ({ type: "mention", attrs: { id, label: `Name ${id}` } });
    const editor = new Editor({
      extensions: [StarterKit, Mention.configure({ HTMLAttributes: { class: "mention" } })],
      content: { type: "doc", content: [{ type: "paragraph", content: [mention("u2"), { type: "text", text: " @u9 " }, mention("u3"), mention("u2")] }] },
    });
    expect(mentionedUserIds(editor.getHTML())).toEqual(["u2", "u3"]);
    editor.destroy();
  });

  it("is empty for text with no mention", () => {
    expect(mentionedUserIds("<p>Hello @someone</p>")).toEqual([]);
    expect(mentionedUserIds("")).toEqual([]);
  });
});
