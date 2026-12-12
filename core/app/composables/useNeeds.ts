/**
 * useNeeds — the gatherer behind a card stack (docs/plan-home-hybrid.md (a),
 * step 8). Role-agnostic and page-agnostic: it takes a list of SOURCES (each
 * loads `NeedItem`s and may know how to commit an instant verb) and deals one
 * ranked stack. The home wires the role's sources (useHomeNeeds); any other
 * page can hand it its own.
 *
 * The rules it keeps, because the sources force them:
 *  - Settle, then pick: sources answer at different times. Nothing is dealt
 *    until every source has answered (the stack shows a skeleton), so the top
 *    card never flickers.
 *  - The top card is sticky: once dealt, a late or refreshed source joins
 *    underneath; it never replaces the card being read.
 *  - A failed source is never "caught up": it is dealt at the bottom as a
 *    one-line "Couldn't load … · Retry" card.
 *  - Later moves a card to the bottom for this visit; a second Later snoozes
 *    it until tomorrow on this device (owner decision (i)). Tier 0 cannot be
 *    snoozed: a second Later only moves it down again, and it is back next visit.
 *  - An instant verb is shown done at once and written after the Undo window
 *    (createDeferredQueue); Undo inside it costs no call. Pending writes are
 *    flushed on pagehide, a hidden tab and unmount.
 */
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from "vue";
import { rankNeeds, splitNeeds, type NeedItem } from "#core/shared/home/needs";
import { createDeferredQueue, type DeferredHandle } from "#core/shared/undo/deferred-commit";

export interface NeedSource {
  /** Stable id: results, failures and retries are keyed by it. */
  id: string;
  /** For the failure card: "Couldn't load {label}". */
  label: string;
  load: () => Promise<NeedItem[]>;
  /** Writes an instant verb (acknowledge, mark done). Absent: the item cannot be completed here. */
  commit?: (item: NeedItem) => Promise<unknown>;
}

export type NeedAction =
  | { kind: "done"; item: NeedItem; handle: DeferredHandle | null; undoable: boolean }
  | { kind: "later"; item: NeedItem; snoozed: boolean };

interface SourceState {
  status: "pending" | "ok" | "error";
  items: NeedItem[];
}

export interface UseNeedsOptions {
  /** Where snoozes are kept (localStorage), e.g. the org id. Absent: no snooze across visits. */
  scope?: MaybeRefOrGetter<string | null | undefined>;
  now?: () => Date;
  /** Undo window, ms. */
  undoMs?: number;
  /** Injected for tests; defaults to localStorage on the client. */
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}

const FAILED = "failed";

/** The next local midnight: "until tomorrow". */
export function tomorrowAt(now: Date): number {
  const d = new Date(now);
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

export function useNeeds(sources: MaybeRefOrGetter<readonly NeedSource[]>, opts: UseNeedsOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const storage =
    opts.storage !== undefined ? opts.storage : typeof window !== "undefined" ? window.localStorage : null;

  const states = ref<Record<string, SourceState>>({});
  const order = shallowRef<string[] | null>(null); // null until dealt
  const done = ref(new Set<string>());
  const laterCount = ref<Record<string, number>>({});
  /** Cards sent to the bottom this visit, in the order they went. */
  const bottom = shallowRef<string[]>([]);
  const history = shallowRef<NeedAction[]>([]);
  const queue = createDeferredQueue({ delay: opts.undoMs, onError: (k) => console.warn("[needs] deferred write failed", k) });

  /* ---- snoozes (per device) ---- */
  const snoozeKey = () => {
    const s = toValue(opts.scope);
    return s ? `needs-snooze:${s}` : null;
  };
  const readSnoozes = (): Record<string, number> => {
    const k = snoozeKey();
    if (!k || !storage) return {};
    try {
      const raw = JSON.parse(storage.getItem(k) || "{}") as Record<string, number>;
      const t = now().getTime();
      return Object.fromEntries(Object.entries(raw).filter(([, until]) => typeof until === "number" && until > t));
    } catch {
      return {};
    }
  };
  const snoozes = ref<Record<string, number>>(readSnoozes());
  const writeSnoozes = () => {
    const k = snoozeKey();
    if (!k || !storage) return;
    try {
      storage.setItem(k, JSON.stringify(snoozes.value));
    } catch {
      /* private mode: a snooze lasts the visit */
    }
  };

  /* ---- loading ---- */
  const list = computed(() => toValue(sources));
  let generation = 0;

  async function loadOne(src: NeedSource, gen: number) {
    states.value = { ...states.value, [src.id]: { status: "pending", items: states.value[src.id]?.items ?? [] } };
    try {
      const items = await src.load();
      if (gen !== generation) return;
      states.value = { ...states.value, [src.id]: { status: "ok", items } };
    } catch {
      if (gen !== generation) return;
      states.value = { ...states.value, [src.id]: { status: "error", items: [] } };
    }
  }

  async function loadAll() {
    const gen = ++generation;
    await Promise.all(list.value.map((s) => loadOne(s, gen)));
  }

  /** Reload every source; the dealt top stays where it is. */
  const refresh = () => loadAll();
  /** Reload one source (the failure card's Retry). */
  const retry = (id: string) => {
    const src = list.value.find((s) => s.id === id);
    return src ? loadOne(src, generation) : Promise.resolve();
  };

  const settled = computed(() => list.value.length > 0 && list.value.every((s) => states.value[s.id] && states.value[s.id]!.status !== "pending"));

  /* ---- the ranked pool ---- */
  const pool = computed(() => {
    const items = list.value.flatMap((s) => states.value[s.id]?.items ?? []);
    const t = now().getTime();
    return rankNeeds(items, now()).filter((i) => !done.value.has(i.key) && !(snoozes.value[i.key] > t && i.snoozable));
  });
  const split = computed(() => splitNeeds(pool.value));

  const failures = computed<NeedItem[]>(() =>
    list.value
      .filter((s) => states.value[s.id]?.status === "error")
      .map((s) => ({
        key: `${FAILED}:${s.id}`,
        source: FAILED,
        hat: "owner",
        tier: 2,
        eyebrow: "Couldn't load",
        title: `Couldn't load ${s.label}`,
        verb: { label: "Retry", kind: "instant" },
        snoozable: false,
        ref: s.id,
      })),
  );

  // Deal once everything has answered; afterwards keep the top sticky and let
  // newcomers rank in underneath.
  watch(
    [settled, () => split.value.cards],
    ([ok, cards]) => {
      if (!ok && order.value === null) return;
      const ranked = cards.map((c) => c.key);
      if (order.value === null) {
        order.value = ranked;
        return;
      }
      const top = order.value[0];
      const keep = new Set(ranked);
      // Laters keep their place at the bottom, in the order they were sent.
      const sentDown = bottom.value.filter((k) => keep.has(k));
      const rest = ranked.filter((k) => k !== top && !sentDown.includes(k));
      order.value = [...(top && keep.has(top) && !sentDown.includes(top) ? [top] : []), ...rest, ...sentDown];
    },
    { immediate: true, deep: false },
  );

  const byKey = computed(() => new Map(pool.value.map((i) => [i.key, i])));
  /** The cards, in dealt order, failures last. Empty until settled. */
  const cards = computed<NeedItem[]>(() => {
    if (order.value === null) return [];
    const map = byKey.value;
    return [...order.value.map((k) => map.get(k)).filter((x): x is NeedItem => !!x), ...failures.value];
  });
  const top = computed(() => cards.value[0] ?? null);
  /** Everything for See all: the cards, then the list-only soft rows. */
  const all = computed(() => [...cards.value, ...split.value.listOnly]);
  const total = computed(() => cards.value.length);
  /** Settled, nothing to do, and nothing failed. */
  const caughtUp = computed(() => settled.value && cards.value.length === 0);

  /* ---- verbs ---- */
  const push = (a: NeedAction) => (history.value = [...history.value.slice(-19), a]);

  /** Later: to the bottom; the second time, snoozed until tomorrow (tier 0 never). */
  function later(key: string) {
    const item = byKey.value.get(key);
    if (!item || order.value === null) return;
    const n = (laterCount.value[key] ?? 0) + 1;
    laterCount.value = { ...laterCount.value, [key]: n };
    const snoozed = n >= 2 && item.snoozable;
    if (snoozed) {
      snoozes.value = { ...snoozes.value, [key]: tomorrowAt(now()) };
      writeSnoozes();
    }
    bottom.value = [...bottom.value.filter((k) => k !== key), key];
    order.value = [...order.value.filter((k) => k !== key), ...(snoozed ? [] : [key])];
    push({ kind: "later", item, snoozed });
  }

  /**
   * Done. An instant verb with a source commit is written after the Undo
   * window; a sheet that already committed (`committed: true`) just leaves.
   */
  function complete(key: string, o: { committed?: boolean } = {}): DeferredHandle | null {
    const item = byKey.value.get(key);
    if (!item) return null;
    let handle: DeferredHandle | null = null;
    if (!o.committed) {
      const src = list.value.find((s) => (states.value[s.id]?.items ?? []).some((i) => i.key === key));
      if (src?.commit) handle = queue.defer(key, () => src.commit!(item));
    }
    done.value = new Set([...done.value, key]);
    push({ kind: "done", item, handle, undoable: !o.committed });
    return handle;
  }

  /** Undo the last action: the card comes back to the top (an unwritten instant verb is cancelled). */
  function undo(): NeedAction | null {
    const last = history.value.at(-1);
    if (!last || (last.kind === "done" && !last.undoable)) return null;
    history.value = history.value.slice(0, -1);
    const key = last.item.key;
    if (last.kind === "done") {
      if (last.handle && !last.handle.undo()) return null; // already written: nothing to take back
      const next = new Set(done.value);
      next.delete(key);
      done.value = next;
    } else {
      laterCount.value = { ...laterCount.value, [key]: Math.max(0, (laterCount.value[key] ?? 1) - 1) };
      if (last.snoozed) {
        const { [key]: _gone, ...rest } = snoozes.value;
        snoozes.value = rest;
        writeSnoozes();
      }
    }
    bottom.value = bottom.value.filter((k) => k !== key);
    if (order.value) order.value = [key, ...order.value.filter((k) => k !== key)];
    return last;
  }
  const canUndo = computed(() => {
    const last = history.value.at(-1);
    return !!last && (last.kind === "later" || last.undoable);
  });

  const flush = () => queue.flush();

  /* ---- lifecycle ---- */
  watch(
    () => list.value.map((s) => s.id).join("|"),
    () => {
      order.value = null;
      void loadAll();
    },
    { immediate: true },
  );
  watch(
    () => toValue(opts.scope),
    () => (snoozes.value = readSnoozes()),
  );

  if (typeof window !== "undefined" && getCurrentInstance()) {
    const onHide = () => void flush();
    const onVis = () => document.visibilityState === "hidden" && void flush();
    onMounted(() => {
      window.addEventListener("pagehide", onHide);
      document.addEventListener("visibilitychange", onVis);
    });
    onBeforeUnmount(() => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVis);
      void flush();
    });
  }

  return {
    settled,
    cards,
    top,
    all,
    listOnly: computed(() => split.value.listOnly),
    total,
    caughtUp,
    failures,
    later,
    complete,
    undo,
    canUndo,
    lastAction: computed(() => history.value.at(-1) ?? null),
    retry,
    refresh,
    flush,
    pending: queue.pending,
  };
}
