/**
 * Editing a comment saves its text with the mentions in that text, and never
 * sends its attachments, which the edit form does not show.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, inject, ref } from "vue";
import CommentItem from "~/components/comments/CommentItem.vue";

const editComment = vi.fn(async () => {});
const at = (id: string) => `<span class="mention" data-type="mention" data-id="${id}" data-label="N">@N</span>`;

beforeEach(() => {
  editComment.mockClear();
  vi.stubGlobal("inject", inject);
  vi.stubGlobal("$fetch", async () => ({ people: [], notes: null }));
  vi.stubGlobal("useConfirm", () => ({ confirm: async () => true }));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d" } } }));
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
  vi.stubGlobal("useDirectusFiles", () => ({ getAuthUrl: (id: string) => id }));
  vi.stubGlobal("usePostingPause", () => ({ paused: ref(false) }));
  vi.stubGlobal("useMemberNames", () => ({ nameOf: () => "Ann" }));
  vi.stubGlobal("useComments", () => ({ editComment, isAuthor: () => true }));
});

const Button = defineComponent({ setup: (_, { slots }) => () => h("button", slots.default?.()) });
const Editor = defineComponent({ name: "EditorStub", props: ["modelValue"], emits: ["update:modelValue"], setup: () => () => h("div") });

/** Opens the edit form, types `body` in place of the old text, and saves. */
async function edit(before: string, body: string) {
  const w = mount(CommentItem, {
    props: {
      comment: { id: "c1", status: "published", target_collection: "hoa_requests", target_id: "r1", body: before, attachments: ["f1"], mentioned_users: ["u2"], user_created: "u1", replies: [] },
      targetCollection: "hoa_requests",
      targetId: "r1",
      organizationId: "o1",
    },
    global: { stubs: { ActionButton: Button, AppButton: Button, ChannelsChannelEditor: Editor, CommentsReactionBar: true, Icon: true } },
  });
  const press = (label: string) => w.findAll("button").find((b) => b.text() === label)!.trigger("click");
  await press("Edit");
  w.findComponent(Editor).vm.$emit("update:modelValue", body);
  await press("Save");
  await flushPromises();
  return editComment.mock.calls;
}

describe("editing a comment", () => {
  it.each([
    ["keeps a mention still in the text", `<p>${at("u2")} new</p>`, ["u2"]],
    ["adds one typed in the edit", `<p>${at("u2")} ${at("u3")}</p>`, ["u2", "u3"]],
    ["drops one taken out", "<p>new</p>", []],
  ])("%s", async (_, body, mentionedUsers) => {
    expect(await edit(`<p>${at("u2")} old</p>`, body)).toEqual([["c1", { body, mentionedUsers }]]);
  });
});
