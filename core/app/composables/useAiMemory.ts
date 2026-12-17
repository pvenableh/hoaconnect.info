// What the assistant remembers (docs/plan-ai-companion.md §3.2): the review list,
// Forget, the scope switch, and the two on/off switches. Every call goes to
// /api/ai/memories and none of them calls a model. Like useAiCredits, it belongs
// to one community: switching drops the lists at once, and a read or a change
// that was still in flight for the old community lands nowhere.

export type MemoryScopeName = "board" | "me";

export interface MemoryItem {
  id: string;
  scope: MemoryScopeName;
  kind: string;
  text: string;
  aboutType: string | null;
  aboutLabel: string | null;
  money: boolean;
  taughtBy: string | null;
  learnedVia: string | null;
  reviewedAt: string | null;
  date: string | null;
  canForget: boolean;
  canKeep: boolean;
  canShare: boolean;
}

/** Background learning, as an admin sees it: the switch and the daily ceiling in credits (null: the default). */
export interface BackgroundView {
  enabled: boolean;
  cap: number | null;
}

export interface MemoryList {
  background?: BackgroundView;
  managementReads: boolean;
  switches: { community: boolean; person: boolean };
  canSwitchCommunity: boolean;
  board: MemoryItem[];
  mine: MemoryItem[];
}

export function useAiMemory(orgId: Ref<string | null | undefined>) {
  const board = ref<MemoryItem[]>([]);
  const mine = ref<MemoryItem[]>([]);
  const switches = ref<{ community: boolean; person: boolean }>({ community: true, person: true });
  const canSwitchCommunity = ref(false);
  const managementReads = ref(false);
  const background = ref<BackgroundView>({ enabled: true, cap: null });
  const loaded = ref(false);

  watch(
    () => orgId.value,
    () => {
      board.value = [];
      mine.value = [];
      switches.value = { community: true, person: true };
      canSwitchCommunity.value = false;
      managementReads.value = false;
      background.value = { enabled: true, cap: null };
      loaded.value = false;
    },
  );

  /** Memory is on for this person here: neither the community nor they have it off. */
  const on = computed(() => switches.value.community && switches.value.person);

  /** Read the lists. A refused or failed read leaves them empty and never throws. */
  async function load() {
    const asked = orgId.value;
    if (!asked) return;
    try {
      const res = await $fetch<MemoryList>("/api/ai/memories", { query: { orgId: asked } });
      if (orgId.value !== asked) return;
      board.value = res.board ?? [];
      mine.value = res.mine ?? [];
      switches.value = res.switches ?? { community: true, person: true };
      canSwitchCommunity.value = !!res.canSwitchCommunity;
      managementReads.value = !!res.managementReads;
      if (res.background) background.value = res.background;
    } catch {
      if (orgId.value !== asked) return;
      board.value = [];
      mine.value = [];
    } finally {
      if (orgId.value === asked) loaded.value = true;
    }
  }

  const drop = (id: string) => {
    board.value = board.value.filter((m) => m.id !== id);
    mine.value = mine.value.filter((m) => m.id !== id);
  };

  /** Forget one. The row stays on the server, marked forgotten. Throws when the route refuses. */
  async function forget(id: string) {
    if (!orgId.value) return;
    // A plain string: the typed routes read this template as /memories/settings, which is PATCH only.
    const url: string = `/api/ai/memories/${encodeURIComponent(id)}`;
    await $fetch(url, { method: "DELETE", query: { orgId: orgId.value } });
    drop(id);
  }

  /** "Keep This to Me" (scope "me") or "Share With the Board" (scope "board"). Throws when refused. */
  async function setScope(id: string, scope: MemoryScopeName): Promise<MemoryItem | null> {
    if (!orgId.value) return null;
    const asked = orgId.value;
    const res = await $fetch<{ memory?: MemoryItem }>(`/api/ai/memories/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { orgId: asked, scope },
    });
    const next = res?.memory ?? null;
    if (next && orgId.value === asked) {
      drop(id);
      (next.scope === "me" ? mine : board).value = [next, ...(next.scope === "me" ? mine : board).value];
    }
    return next;
  }

  /** The person's own switch, or the community's (admins). Throws when refused. */
  async function setSwitch(which: Partial<{ person: boolean; community: boolean; background: boolean; backgroundCap: number | null }>) {
    if (!orgId.value) return;
    const asked = orgId.value;
    const res = await $fetch<{ switches: { community: boolean; person: boolean }; background?: BackgroundView }>("/api/ai/memories/settings", {
      method: "PATCH",
      body: { orgId: asked, ...which },
    });
    if (res?.switches && orgId.value === asked) switches.value = res.switches;
    if (res?.background && orgId.value === asked) background.value = res.background;
  }

  return { board, mine, switches, on, canSwitchCommunity, managementReads, background, loaded, load, forget, setScope, setSwitch };
}
