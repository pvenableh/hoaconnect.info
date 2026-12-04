/**
 * The deck editor's writes (core/shared/presentations/editor.ts): images go
 * one at a time and in order, a failure keeps what was stored, a refused
 * reorder puts the old order back, and state follows the server's answers.
 * Plus where the work pages live for this viewer (usePresentationsBase).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { computed, reactive } from "vue";
import { createPresentationEditor, slideFileProblem, type EditorSlide, type EditorState } from "#core/shared/presentations/editor";
import { usePresentationsBase } from "#core/app/composables/usePresentationsBase";

const ORG = "org-1";
const DECK = "deck-1";

const slide = (id: string, sort: number, over: Partial<EditorSlide> = {}): EditorSlide => ({
  id,
  sort,
  kind: "image",
  file: `file-${id}`,
  width: 1600,
  height: 900,
  alt_text: null,
  live_ref: null,
  ...over,
});
const image = (name: string, type = "image/jpeg", size = 1000) => new File([new Uint8Array(size)], name, { type });

type Call = { path: string; method: string; body: any; query: any };
let calls: Call[];
let respond: (call: Call) => any;
let state: EditorState;
let orgId: string | null;

const editor = () =>
  createPresentationEditor({
    state,
    orgId: () => orgId,
    id: () => DECK,
    request: async (path, init) => {
      const call = { path, method: init?.method ?? "GET", body: init?.body, query: init?.query };
      calls.push(call);
      return respond(call);
    },
  });

beforeEach(() => {
  calls = [];
  orgId = ORG;
  state = reactive<EditorState>({
    deck: { id: DECK, title: "Budget", description: null, status: "draft", show_before_meeting: false },
    slides: [slide("a", 1), slide("b", 2), slide("c", 3)],
    upload: null,
  });
  respond = () => ({});
});

describe("loading", () => {
  it("reads the deck and its slides for the community", async () => {
    state.deck = null;
    state.slides = [];
    respond = () => ({ presentation: { id: DECK, title: "Budget" }, slides: [slide("a", 1)] });
    await editor().load();
    expect(calls).toEqual([{ path: `/api/org/presentations/${DECK}`, method: "GET", body: undefined, query: { orgId: ORG } }]);
    expect(state.deck).toMatchObject({ title: "Budget" });
    expect(state.slides.map((s) => s.id)).toEqual(["a"]);
  });

  it("sends nothing without a community", async () => {
    orgId = null;
    await expect(editor().load()).rejects.toThrow("No organization selected");
    expect(calls).toEqual([]);
  });
});

describe("changing the deck", () => {
  it("state follows the server's answer", async () => {
    respond = () => ({ presentation: { id: DECK, title: "Budget 2027", description: null, status: "published", show_before_meeting: true } });
    await editor().patch({ status: "published" });
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { orgId: ORG, status: "published" } });
    expect(state.deck).toMatchObject({ title: "Budget 2027", status: "published", show_before_meeting: true });
  });

  it("a refusal changes nothing", async () => {
    respond = () => {
      throw Object.assign(new Error("400"), { data: { message: "Add a slide before publishing" } });
    };
    await expect(editor().patch({ status: "published" })).rejects.toMatchObject({ data: { message: "Add a slide before publishing" } });
    expect(state.deck?.status).toBe("draft");
  });
});

describe("uploading images", () => {
  const stored = () => calls.filter((c) => c.method === "POST").map((c) => (c.body as FormData).get("file") as File).map((f) => f.name);

  it("sends one image per request, in the order given, and appends each", async () => {
    let n = 0;
    respond = () => ({ slide: slide(`new-${++n}`, 3 + n) });
    const sending = editor().uploadImages([image("1.jpg"), image("2.png", "image/png"), image("3.webp", "image/webp")]);
    const result = await sending;
    expect(stored()).toEqual(["1.jpg", "2.png", "3.webp"]);
    expect(calls.every((c) => c.path === `/api/org/presentations/${DECK}/slides`)).toBe(true);
    expect((calls[0]!.body as FormData).get("orgId")).toBe(ORG);
    // The fields go before the file.
    expect([...(calls[0]!.body as FormData).keys()]).toEqual(["orgId", "file"]);
    expect(state.slides.map((s) => s.id)).toEqual(["a", "b", "c", "new-1", "new-2", "new-3"]);
    expect(result).toEqual({ done: 3, total: 3, failed: [] });
    expect(state.upload).toBeNull();
  });

  it("waits for each image before sending the next, and shows progress", async () => {
    const order: string[] = [];
    const progress: Array<number | undefined> = [];
    respond = async (call) => {
      const name = ((call.body as FormData).get("file") as File).name;
      order.push(`start ${name}`);
      progress.push(state.upload?.done);
      await Promise.resolve();
      order.push(`end ${name}`);
      return { slide: slide(name, 9) };
    };
    await editor().uploadImages([image("1.jpg"), image("2.jpg")]);
    expect(order).toEqual(["start 1.jpg", "end 1.jpg", "start 2.jpg", "end 2.jpg"]);
    expect(progress).toEqual([0, 1]);
  });

  it("a failure keeps what was stored and the rest still go", async () => {
    respond = (call) => {
      const name = ((call.body as FormData).get("file") as File).name;
      if (name === "2.jpg") throw Object.assign(new Error("413"), { data: { message: "Your association has run out of file storage." } });
      return { slide: slide(name, 9) };
    };
    const result = await editor().uploadImages([image("1.jpg"), image("2.jpg"), image("3.jpg")]);
    expect(state.slides.map((s) => s.id)).toEqual(["a", "b", "c", "1.jpg", "3.jpg"]);
    expect(result).toEqual({ done: 3, total: 3, failed: [{ name: "2.jpg", message: "Your association has run out of file storage." }] });
  });

  it("does not send a file that is not an image or is over 4 MB", async () => {
    respond = () => ({ slide: slide("ok", 4) });
    const result = await editor().uploadImages([image("deck.pdf", "application/pdf"), image("big.jpg", "image/jpeg", 4 * 1024 * 1024 + 1), image("ok.jpg")]);
    expect(stored()).toEqual(["ok.jpg"]);
    expect(result.failed.map((f) => f.name)).toEqual(["deck.pdf", "big.jpg"]);
    expect(slideFileProblem(image("ok.jpg", "image/jpeg", 4 * 1024 * 1024))).toBeNull();
  });

  it("stops sending at 200 slides", async () => {
    state.slides = Array.from({ length: 199 }, (_, i) => slide(`s${i}`, i + 1));
    respond = () => ({ slide: slide("last", 200) });
    const result = await editor().uploadImages([image("1.jpg"), image("2.jpg")]);
    expect(stored()).toEqual(["1.jpg"]);
    expect(state.slides).toHaveLength(200);
    expect(result.failed).toEqual([{ name: "2.jpg", message: "A presentation holds at most 200 slides." }]);
  });
});

describe("slides", () => {
  it("adds a live slide at the end once the server has, and a refusal adds nothing", async () => {
    respond = () => ({ slide: slide("p", 4, { kind: "poll", file: null, live_ref: "poll-1" }) });
    await editor().addLiveSlide("poll", "poll-1");
    expect(calls[0]).toMatchObject({ path: `/api/org/presentations/${DECK}/slides/live`, method: "POST", body: { orgId: ORG, kind: "poll", ref: "poll-1" } });
    expect(state.slides.map((s) => s.id)).toEqual(["a", "b", "c", "p"]);
    respond = () => {
      throw new Error("Poll not found");
    };
    await expect(editor().addLiveSlide("poll", "gone")).rejects.toThrow("Poll not found");
    expect(state.slides).toHaveLength(4);
  });

  it("saves alt text trimmed, and blank as none", async () => {
    respond = (call) => ({ slide: { ...slide("a", 1), alt_text: call.body.alt_text } });
    await editor().saveAltText("a", "  Cover page ");
    expect(calls[0]).toMatchObject({ path: `/api/org/presentations/${DECK}/slides/a`, method: "PATCH", body: { orgId: ORG, alt_text: "Cover page" } });
    expect(state.slides[0]!.alt_text).toBe("Cover page");
    await editor().saveAltText("a", "   ");
    expect(calls[1]!.body.alt_text).toBeNull();
    expect(state.slides[0]!.alt_text).toBeNull();
  });

  it("removes a slide once the server has", async () => {
    await editor().removeSlide("b");
    expect(calls[0]).toMatchObject({ path: `/api/org/presentations/${DECK}/slides/b`, method: "DELETE", query: { orgId: ORG } });
    expect(state.slides.map((s) => s.id)).toEqual(["a", "c"]);
    respond = () => {
      throw new Error("boom");
    };
    await expect(editor().removeSlide("a")).rejects.toThrow("boom");
    expect(state.slides.map((s) => s.id)).toEqual(["a", "c"]);
  });

  it("reorders at once, sending the full list in order", async () => {
    const [a, b, c] = state.slides;
    let during: string[] = [];
    respond = () => {
      during = state.slides.map((s) => s.id);
      return {};
    };
    await editor().reorder([c!, a!, b!]);
    expect(during).toEqual(["c", "a", "b"]);
    expect(calls[0]).toMatchObject({ path: `/api/org/presentations/${DECK}/slides/order`, method: "PUT", body: { orgId: ORG, ids: ["c", "a", "b"] } });
    expect(state.slides.map((s) => [s.id, s.sort])).toEqual([["c", 1], ["a", 2], ["b", 3]]);
  });

  it("puts the old order back when the server refuses the new one", async () => {
    const [a, b, c] = state.slides;
    respond = () => {
      throw new Error("400");
    };
    await expect(editor().reorder([b!, a!, c!])).rejects.toThrow("400");
    expect(state.slides.map((s) => [s.id, s.sort])).toEqual([["a", 1], ["b", 2], ["c", 3]]);
  });

  it("sends nothing when the order is unchanged", async () => {
    await editor().reorder([...state.slides]);
    expect(calls).toEqual([]);
  });

  it("deleting the deck empties the editor", async () => {
    await editor().removeDeck();
    expect(calls[0]).toMatchObject({ path: `/api/org/presentations/${DECK}`, method: "DELETE", query: { orgId: ORG } });
    expect(state.deck).toBeNull();
    expect(state.slides).toEqual([]);
  });
});

describe("where the work pages live", () => {
  const at = (path: string) => {
    vi.stubGlobal("useRoute", () => reactive({ path }));
    vi.stubGlobal("computed", computed);
    return usePresentationsBase();
  };

  it("under /admin for an admin", () => {
    for (const path of ["/lenox/admin/meetings", "/lenox/admin/presentations/d1"]) {
      const base = at(path);
      expect(base.list()).toBe("/admin/meetings?tab=presentations");
      expect(base.editor("d1")).toBe("/admin/presentations/d1");
    }
  });

  it("under /manage for a manager, helper or committee", () => {
    for (const path of ["/lenox/manage/meetings", "/lenox/manage/presentations/d1"]) {
      const base = at(path);
      expect(base.managed.value).toBe(true);
      expect(base.list()).toBe("/manage/meetings?tab=presentations");
      expect(base.editor("d1")).toBe("/manage/presentations/d1");
    }
  });

  it("a community whose slug is manage is still an admin's", () => {
    expect(at("/manage/admin/meetings").editor("d1")).toBe("/admin/presentations/d1");
  });

  it("the viewer is the same page for everyone; Present asks for full screen", () => {
    const base = at("/lenox/manage/presentations/d1");
    expect(base.viewer("d1")).toBe("/presentations/d1");
    expect(base.viewer("d1", { present: true })).toBe("/presentations/d1?present=1");
  });
});
