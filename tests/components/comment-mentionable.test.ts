/**
 * The @ list in a comment offers who the server says can read it, narrows with
 * the Internal note switch, and tells staff whom a mention already in the text
 * would not reach. Channels keep their own list.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, inject, onBeforeUnmount, onMounted, ref, useId } from "vue";
import { gate, openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const fetchMock = vi.fn();
const listMembers = vi.fn(async (..._a: any[]): Promise<any[]> => []);
const createComment = vi.fn(async () => ({}));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("inject", inject);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useId", useId);
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d" } } }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
vi.stubGlobal("useDirectusItems", () => ({ list: listMembers }));
vi.stubGlobal("useDirectusFiles", () => ({ getAuthUrl: () => "" }));
vi.stubGlobal("useOrgStorage", () => ({}));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn() }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: () => "Ann" }));
vi.stubGlobal("usePostingPause", () => ({ paused: ref(false), composerLine: ref("") }));
vi.stubGlobal("useComments", () => ({ createComment, editComment: vi.fn(), isAuthor: () => true }));

const Composer = (await import("../../app/components/comments/CommentComposer.vue")).default;
const Item = (await import("../../app/components/comments/CommentItem.vue")).default;
const Editor = (await import("../../app/components/channels/ChannelEditor.vue")).default;

const ChannelsChannelEditor = defineComponent({ name: "EditorStub", props: ["modelValue", "mentionables"], setup: () => () => h("textarea") });
const person = (id: string, name: string) => ({ id, name, avatar: null });
const BO = person("bo", "Bo Bell");
const MO = person("mo", "Mo Mgr");
const TY = person("ty", "Ty Tran");
const STAFF = { people: [BO, MO, TY], notes: ["mo"] };
const at = (id: string, name: string) => `<p><span data-type="mention" data-id="${id}" data-label="${name}">@${name}</span></p>`;

const THREAD = { targetCollection: "hoa_requests", targetId: "r1", organizationId: "o1" };
const compose = async () => {
  const page = await openScreen(Composer, { ...THREAD, canPostInternal: true }, { ChannelsChannelEditor });
  const editor = page.w.findComponent(ChannelsChannelEditor);
  const names = async () => (await editor.props("mentionables")()).map((p: any) => p.label);
  const line = () => page.w.find("[data-testid=comment-mention-unreached]");
  return { ...page, editor, names, line };
};

beforeEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  fetchMock.mockResolvedValue(STAFF);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("writing a comment", () => {
  it("reads the thread's list once, on entering the field, and narrows it for an internal note", async () => {
    const { w, state, names } = await compose();
    expect(fetchMock).not.toHaveBeenCalled();
    await w.get("textarea").trigger("focusin");
    await w.get("textarea").trigger("focusin");
    expect(await names()).toEqual(["Bo Bell", "Mo Mgr", "Ty Tran"]);
    state.isInternal = true;
    expect(await names()).toEqual(["Mo Mgr"]);
    expect(fetchMock.mock.calls).toEqual([["/api/org/comments/mentionable", { query: { orgId: "o1", collection: "hoa_requests", id: "r1" } }]]);
  });

  it("says who won't be told once Internal note is on, and stops when it is off or they are taken out", async () => {
    const { w, state, line } = await compose();
    await w.get("textarea").trigger("focusin");
    state.body = at("bo", "Bo Bell") + at("mo", "Mo Mgr") + at("me", "Me");
    await flushPromises();
    expect(line().exists()).toBe(false);
    state.isInternal = true;
    await flushPromises();
    expect(line().text()).toBe("Bo Bell can't read internal notes here and won't be notified.");
    state.body += at("ty", "Ty Tran");
    await flushPromises();
    expect(line().text()).toBe("Bo Bell and Ty Tran can't read internal notes here and won't be notified.");
    state.body = at("mo", "Mo Mgr");
    await flushPromises();
    expect(line().exists()).toBe(false);
    state.body = at("bo", "Bo Bell");
    state.isInternal = false;
    await flushPromises();
    expect(line().exists()).toBe(false);
  });

  it("names someone pasted into a public comment to staff, and never to a resident", async () => {
    const staff = await compose();
    staff.state.body = at("gone", "Al Gone");
    await flushPromises();
    expect(staff.line().text()).toBe("Al Gone can't read this comment and won't be notified.");
    fetchMock.mockResolvedValue({ people: [MO], notes: null });
    const resident = await compose();
    resident.state.body = at("bo", "Bo Bell");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(resident.line().exists()).toBe(false);
  });

  it("offers no one when the list can't be read, says nothing, and asks again next time", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const { state, names, line } = await compose();
    state.body = at("bo", "Bo Bell");
    await flushPromises();
    expect(line().exists()).toBe(false);
    expect(await names()).toEqual(["Bo Bell", "Mo Mgr", "Ty Tran"]);
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await (await compose()).names()).toEqual([]);
  });
});

describe("editing a comment", () => {
  const edit = async (comment: Record<string, unknown>) => {
    const page = await openScreen(
      Item,
      { ...THREAD, comment: { id: "c1", user_created: "me", replies: [], ...comment } },
      { ChannelsChannelEditor },
    );
    page.state.startEdit();
    await flushPromises();
    return { ...page, line: page.w.find("[data-testid=comment-mention-unreached]") };
  };

  it("asks about that comment, and names who it doesn't reach", async () => {
    fetchMock.mockResolvedValue({ people: [MO], notes: ["mo"] });
    const { w, line } = await edit({ is_internal: true, body: at("bo", "Bo Bell") + at("mo", "Mo Mgr") });
    expect(fetchMock.mock.calls[0]![1].query).toMatchObject({ id: "r1", comment: "c1" });
    expect((await w.findComponent(ChannelsChannelEditor).props("mentionables")()).map((p: any) => p.id)).toEqual(["mo"]);
    expect(line.text()).toBe("Bo Bell can't read internal notes here and won't be notified.");
  });

  it("reads nothing until Edit is pressed", async () => {
    await openScreen(Item, { ...THREAD, comment: { id: "c1", user_created: "me", replies: [], body: at("bo", "Bo Bell") } }, { ChannelsChannelEditor });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the editor's @ list", () => {
  const items = async (props: Record<string, unknown>, query: string) => {
    const { state } = await openScreen(Editor, { organizationId: "o1", ...props });
    return state.mentionSuggestion.items({ query });
  };

  it("filters the given people by what is typed, 20 at most, without reading members", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, label: `Pat ${i}` }));
    const mentionables = async () => [...many, { id: "bo", label: "Bo Bell" }];
    expect(await items({ mentionables }, "BELL")).toEqual([{ id: "bo", label: "Bo Bell" }]);
    expect(await items({ mentionables }, "pat")).toHaveLength(20);
    expect(listMembers).not.toHaveBeenCalled();
  });

  it("waits for a list still on its way", async () => {
    const g = gate([{ id: "bo", label: "Bo Bell" }]);
    const got = items({ mentionables: () => g.wait }, "");
    await flushPromises();
    g.go();
    expect(await got).toHaveLength(1);
  });

  it("reads the community's members for a channel, as before", async () => {
    listMembers.mockResolvedValueOnce([{ user: { id: "bo", first_name: "Bo", last_name: "Bell" } }]);
    expect((await items({}, "")).map((u: any) => u.label)).toEqual(["Bo Bell"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
