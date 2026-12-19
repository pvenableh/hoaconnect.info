// Editing presence (plan-inbox-and-presence §3.1). While `active` is true and
// the tab is visible, beat every 15 s to POST /api/org/presence and keep the
// people who are editing the same record in `others`. It warns and never
// locks. Closing the tab sends `leaving`; failures are silent.

import { EDITING_BEAT_MS } from "#core/shared/presence/rules";

export interface EditingOther {
  id: string;
  name: string;
  avatar: string | null;
}

type Src<T> = MaybeRefOrGetter<T>;

export function useEditingPresence(
  collection: Src<string | null | undefined>,
  id: Src<string | null | undefined>,
  active: Src<boolean>,
  orgId?: Src<string | null | undefined>
) {
  const others = ref<EditingOther[]>([]);
  const org: Src<string | null | undefined> = orgId ?? useState<string | null>("selectedOrgId", () => null);
  let timer: ReturnType<typeof setInterval> | null = null;
  let current: { orgId: string; collection: string; id: string } | null = null;

  const post = (t: NonNullable<typeof current>, leaving: boolean) =>
    $fetch<{ others?: EditingOther[] }>("/api/org/presence", {
      method: "POST",
      body: { orgId: t.orgId, target_collection: t.collection, target_id: t.id, ...(leaving ? { leaving: true } : {}) },
      ...(leaving ? ({ keepalive: true } as object) : {}),
    });

  const beat = async () => {
    const t = current;
    if (!t || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    try {
      const res = await post(t, false);
      if (current === t) others.value = res?.others ?? [];
    } catch {
      /* presence is best-effort */
    }
  };

  const stop = (leave: boolean) => {
    if (timer) clearInterval(timer);
    timer = null;
    const t = current;
    current = null;
    others.value = [];
    if (leave && t) void post(t, true).catch(() => {});
  };

  const start = (t: NonNullable<typeof current>) => {
    stop(true);
    current = t;
    void beat();
    timer = setInterval(beat, EDITING_BEAT_MS);
  };

  const onVisible = () => {
    if (document.visibilityState === "visible") void beat();
  };
  const onPageHide = () => stop(true);

  if (import.meta.client) {
    watch(
      () => [toValue(active), toValue(org), toValue(collection), toValue(id)] as const,
      ([on, o, c, i]) => {
        if (on && o && c && i) start({ orgId: o, collection: c, id: i });
        else stop(true);
      },
      { immediate: true }
    );
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onPageHide);
    onScopeDispose(() => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onPageHide);
      stop(true);
    });
  }

  return { others };
}
