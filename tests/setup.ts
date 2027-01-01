import { vi, beforeEach } from "vitest";
import { computed, ref, readonly, reactive, watch, watchEffect, nextTick, onScopeDispose, getCurrentScope, toRaw, toValue, unref } from "vue";
import { useFirstLoad } from "#core/app/composables/useFirstLoad";
import { useSaving } from "#core/app/composables/useSaving";
import { useSkipWhy } from "#core/app/composables/useSkipWhy";

// Provide Nuxt auto-imports as globals so composables/utils import cleanly in
// plain vitest (no Nuxt runtime). Anything session/Directus-shaped is stubbed
// per-test with vi.stubGlobal.
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("reactive", reactive);
vi.stubGlobal("watch", watch);
vi.stubGlobal("watchEffect", watchEffect);
vi.stubGlobal("nextTick", nextTick);
vi.stubGlobal("readonly", readonly);
vi.stubGlobal("onScopeDispose", onScopeDispose);
vi.stubGlobal("getCurrentScope", getCurrentScope);
vi.stubGlobal("toRaw", toRaw);
vi.stubGlobal("toValue", toValue);
vi.stubGlobal("unref", unref);

// useState dedupes by key like real Nuxt (two callers of useState("x") share
// one ref) — composables like useAppSlideOverStack rely on that. The store
// resets between tests.
const stateStore = new Map<string, ReturnType<typeof ref>>();
vi.stubGlobal("useState", (key: string, init?: () => unknown) => {
  if (!stateStore.has(key)) stateStore.set(key, ref(init?.()));
  return stateStore.get(key)!;
});
beforeEach(() => {
  stateStore.clear();
});

// The community on screen (useScreenOrgId): the tests' shared state stands for it.
// tests/composables/community-on-address.test.ts runs the real one.
vi.stubGlobal("useScreenOrgId", () => useState("selectedOrgId", () => null));
vi.stubGlobal("useScreenKey", (name: string) => name);

// The real ones: every form and sheet that saves runs through them
// (docs/spec-saving-state.md). They need no session, only Vue and the DOM.
vi.stubGlobal("useSaving", useSaving);
vi.stubGlobal("useFirstLoad", useFirstLoad);
vi.stubGlobal("useSkipWhy", useSkipWhy);

// h3's createError — return an Error carrying statusCode like H3Error does,
// so `throw createError({...})` is assertable in tests.
vi.stubGlobal("createError", (input: { statusCode?: number; message?: string }) =>
  Object.assign(new Error(input?.message || "error"), input)
);

// Helper and committee areas (docs/spec-delegation.md): the access utils read
// them beside getManagerGrants. Fail-closed by default; a test that needs a
// helper stubs its own.
vi.stubGlobal("getHelperAreas", async () => []);

// The fund ledger's post (core/server/utils/ledger-post.ts) is a Nitro auto-import that routes call after
// a money write. Off by default here; tests/server/ledger-writer.test.ts exercises the real writer.
vi.stubGlobal("postLedgerFor", async () => null);
