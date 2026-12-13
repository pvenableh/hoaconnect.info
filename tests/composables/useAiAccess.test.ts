/**
 * useAiAccess reads the `ai` map off the role-context fetch and nothing else,
 * stays off until it has it, and a 403 with `why` from any AI route turns that
 * surface off (docs/plan-ai-access.md P4).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useAiAccess } from "#core/app/composables/useAiAccess";
import { useRoleContext } from "#core/app/composables/useRoleContext";
import { refusedSurface, watchAiRefusals } from "#core/shared/ai/refusal";

const ALL_ON = { ask: true, assistant: true, draft: true, notices: true, director: true };

let ai: Record<string, boolean>;
let off: string[];
let fetches: string[];
const sessionUser = ref<{ id: string } | null>({ id: "user-1" });

beforeEach(() => {
  ai = { ...ALL_ON, ask: false };
  off = [];
  fetches = [];
  vi.stubGlobal("useUserSession", () => ({ user: sessionUser }));
  vi.stubGlobal("useModules", () => ({ isEnabled: (key: string) => !off.includes(key) }));
  vi.stubGlobal("useRequestFetch", () => async (url: string) => {
    fetches.push(url);
    return { context: null, actors: [], capabilities: [], ai };
  });
  (globalThis as any).useState("selectedOrgId", () => null).value = "org-1";
});

const refusal = (surface: string, why = "not_in_audience") =>
  new Response(JSON.stringify({ statusCode: 403, data: { ai: surface, why } }), { status: 403 });

describe("useAiAccess", () => {
  it("is off until the map has loaded, then follows it", async () => {
    const access = useAiAccess();
    expect(access.can("assistant")).toBe(false);
    await access.load();
    expect(access.can("assistant")).toBe(true);
    expect(access.can("ask")).toBe(false);
    expect(fetches).toEqual(["/api/org/role-context"]);
  });

  it("shares one fetch, and reads again only on reload", async () => {
    await useAiAccess().load();
    await useAiAccess().load();
    expect(fetches).toHaveLength(1);
    await useAiAccess().reload();
    expect(fetches).toHaveLength(2);
  });

  it("follows the community's switch as soon as Settings changes it", async () => {
    const access = useAiAccess();
    await access.load();
    off = ["ai_draft"];
    expect(access.can("draft")).toBe(false);
  });

  it("is not the next person's after a sign-in as someone else in the same tab (4.6)", async () => {
    const access = useAiAccess();
    await access.load();
    expect(access.can("assistant")).toBe(true);
    sessionUser.value = { id: "user-2" };
    // The last person's map no longer answers for this one…
    expect(access.can("assistant")).toBe(false);
    // …and a load reads theirs.
    await access.load();
    expect(fetches).toHaveLength(2);
    sessionUser.value = { id: "user-1" };
  });

  it("is off again for a community whose map has not loaded", async () => {
    const access = useAiAccess();
    await access.load();
    (globalThis as any).useState("selectedOrgId", () => null).value = "org-2";
    expect(access.can("assistant")).toBe(false);
  });
});

describe("a 403 with why", () => {
  const wrapped = (res: Response) =>
    watchAiRefusals(async () => res, () => "org-1", useRoleContext().refuseAi);

  it("turns that surface off before the caller sees the response, body unread", async () => {
    const access = useAiAccess();
    await access.load();
    const res = await wrapped(refusal("assistant"))("/api/ai/chat");
    expect(access.can("assistant")).toBe(false);
    expect(access.can("draft")).toBe(true);
    expect((await res.json()).data.why).toBe("not_in_audience");
  });

  it("leaves everything alone for any other 403", async () => {
    const access = useAiAccess();
    await access.load();
    await wrapped(new Response("Forbidden", { status: 403 }))("/api/ai/notices");
    await wrapped(new Response(JSON.stringify({ data: { ai: "assistant" } }), { status: 403 }))("/api/x");
    expect(access.can("assistant")).toBe(true);
  });

  it("ignores a late answer for a community no longer on screen", async () => {
    const access = useAiAccess();
    await access.load();
    useRoleContext().refuseAi("org-0", "draft");
    expect(access.can("draft")).toBe(true);
  });

  it("names a surface only when the body carries one it knows", () => {
    expect(refusedSurface({ data: { ai: "director", why: "role" } })).toBe("director");
    expect(refusedSurface({ data: { ai: "everything", why: "role" } })).toBeNull();
    expect(refusedSurface(null)).toBeNull();
  });
});

describe("a 402 member_cap", () => {
  const capped = (body: unknown) => new Response(JSON.stringify(body), { status: 402 });

  it("reports the cap, and leaves an empty community wallet alone", async () => {
    const seen: string[] = [];
    const wrapped = (res: Response) =>
      watchAiRefusals(async () => res, () => "org-1", () => {}, (orgId) => seen.push(orgId));
    await wrapped(capped({ error: "insufficient_credits" }))("/api/ai/chat");
    expect(seen).toEqual([]);
    const res = await wrapped(capped({ statusCode: 402, data: { error: "member_cap" } }))("/api/ai/chat");
    expect(seen).toEqual(["org-1"]);
    expect((await res.json()).data.error).toBe("member_cap");
  });
});
