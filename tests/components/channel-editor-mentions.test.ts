/**
 * The @ list in the shared editor (channels, comments, requests) shows people's
 * own names and emails. Whatever they typed there is text, never markup.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ref } from "vue";
import ChannelEditor from "~/components/channels/ChannelEditor.vue";

const listMembers = vi.fn();
enableAutoUnmount(afterEach);

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d" } } }));
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
  vi.stubGlobal("useDirectusItems", () => ({ list: listMembers }));
  vi.stubGlobal("useDirectusFiles", () => ({}));
  vi.stubGlobal("useOrgStorage", () => ({}));
});
afterEach(() => vi.unstubAllGlobals());

const person = (id: string, name: string, email: string | null = null, avatar: string | null = null) => ({
  id: `m-${id}`,
  user: { id, first_name: name, last_name: "", email, avatar },
});

/** Mounts the editor with these members and types "@" (plus `query`). */
async function openList(members: unknown[], query = "") {
  listMembers.mockResolvedValue(members);
  const w = mount(ChannelEditor, {
    props: { organizationId: "o1" },
    global: { stubs: { AppButton: true, Icon: true, Separator: true, StorageFilePickerButton: true } },
    attachTo: document.body,
  });
  await flushPromises();
  const dom = w.get(".tiptap").element as HTMLElement & { editor: any };
  dom.editor.commands.insertContent(`@${query}`);
  await vi.waitFor(() => expect(w.find(".mentions-menu").element?.childElementCount).toBe(1));
  const rows = () => w.findAll(".mentions-menu [data-index]");
  const press = (key: string) => dom.editor.view.someProp("handleKeyDown", (f: any) => f(dom.editor.view, new KeyboardEvent("keydown", { key })));
  return { w, rows, press, html: () => dom.editor.getHTML() as string };
}

describe("the @ list", () => {
  const NAME = `Ann"><img src="x" onerror="alert(1)"><b>Lee</b>`;
  const EMAIL = `"<script>alert(2)</script><i>a</i>"@example.com`;

  it("shows markup in a name or an email as the text it is", async () => {
    const { w, rows } = await openList([person("u1", NAME, EMAIL)]);
    const row = rows()[0]!;

    // One picture, ours, and no element or attribute out of their text.
    expect(w.findAll(".mentions-menu img")).toHaveLength(1);
    expect(w.find(".mentions-menu").findAll("script, b, i, [onerror]")).toHaveLength(0);
    expect(row.get("img").attributes("alt")).toBe(NAME);
    expect(row.get(".font-medium").element.textContent).toBe(NAME);
    expect(row.get(".text-xs").element.textContent).toBe(EMAIL);
  });

  it("keeps a quote in a name or a picture address inside its attribute", async () => {
    const { rows } = await openList([person("u1", `Ann" onerror="alert(1)`, null, `a" onload="alert(2)`)]);
    const img = rows()[0]!.get("img");
    expect(Object.keys(img.attributes()).sort()).toEqual(["alt", "class", "src"]);
    expect(img.attributes("alt")).toBe(`Ann" onerror="alert(1)`);
  });

  it("lists each person with picture, name and email, the first one marked", async () => {
    const { rows } = await openList([person("u1", "Ann Lee", "ann@example.com"), person("u2", "Bo Day", null, "pic")]);
    expect(rows().map((r) => r.attributes("data-index"))).toEqual(["0", "1"]);
    expect(rows().map((r) => r.classes("t-bg-subtle"))).toEqual([true, false]);
    expect(rows()[0]!.get("img").attributes("src")).toContain("ui-avatars.com/api/?name=Ann%20Lee&background");
    expect(rows()[1]!.get("img").attributes("src")).toContain("pic");
    expect(rows()[0]!.get(".text-xs").text()).toBe("ann@example.com");
    expect(rows()[1]!.find(".text-xs").exists()).toBe(false);
  });

  it("moves with the arrows and inserts the marked person on Enter, as text", async () => {
    const { w, rows, press, html } = await openList([person("u1", "Ann"), person("u2", NAME)]);
    press("ArrowDown");
    expect(rows().map((r) => r.classes("t-bg-subtle"))).toEqual([false, true]);
    press("Enter");
    expect(w.emitted("mention")![0]).toMatchObject([{ id: "u2", label: NAME }]);
    expect(w.find(".mentions-menu").exists()).toBe(false);

    const stored = document.createElement("template");
    stored.innerHTML = html();
    expect(stored.content.querySelectorAll("img, b, [onerror]")).toHaveLength(0);
    expect(stored.content.querySelector(".mention")!.textContent).toBe(`@${NAME}`);
  });

  it("inserts the person whose row is clicked, wherever in the row", async () => {
    const { w, rows } = await openList([person("u1", "Ann"), person("u2", "Bo")]);
    await rows()[1]!.get(".font-medium").trigger("click");
    expect(w.emitted("mention")![0]).toMatchObject([{ id: "u2" }]);
  });

  it("says when nobody matches", async () => {
    const { w, rows } = await openList([person("u1", "Ann")], "zzz");
    expect(rows()).toHaveLength(0);
    expect(w.get(".mentions-menu").text()).toBe("No users found");
  });
});
