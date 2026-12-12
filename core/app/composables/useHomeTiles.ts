// The home's tiles for one community (docs/plan-home-hybrid.md (b), (d)):
// which tiles show, in what order, and the edits that change them.
//
// Where the layout comes from, in order:
//   1. this device's cache (`home-tiles:<orgId>`, { tiles, roles }), for the
//      first paint, so the tiles' skeletons sit where the numbers will land;
//   2. the account (`app_prefs.home.orgs[orgId]`), which wins once it arrives,
//      unless the person has already changed something on this page (their
//      change is newer, and is on its way to the account anyway).
// Both go through `mergeLayout` with today's catalog for the person's hats, so
// a tile that is not allowed now is hidden, never dropped from storage.
//
// Every change writes the cache at once and PATCHes the account 800 ms after
// the last one (`{ home: { orgId, tiles } }`); a pending save is flushed when
// the page hides and when the caller unmounts.
//
// THE READ: `useAppearance` fetches app_prefs once per session but keeps only
// the tint and the attention line, and does not expose the object. So the
// account copy lives here in a shared `useState` ("app-prefs:account"), filled
// by one GET per session (the "app-prefs:pulled" flag), and refreshed from the
// PATCH response. Any later reader of the whole app_prefs object should use
// `useAccountAppPrefs()` below rather than fetch again.
import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from "vue";
import {
  TILE_CAP,
  cleanTiles,
  mergeLayout,
  tilesFor,
  type SavedLayout,
  type TileContext,
  type TileKey,
  type TileOffer,
} from "#core/shared/home/tiles";
import type { HomeRole } from "#core/shared/home/roles";
import type { AppPrefs } from "#core/shared/nav/app-prefs";

/** Debounce for the account save. */
export const HOME_TILES_SAVE_DELAY = 800;
/**
 * The device cache is per person AND community: a key without the person let a
 * second account on the same device (a shared tablet, or demo personas) paint
 * the first one's layout, filtered to its own hats, until the account answered;
 * with no account entry to answer, that stuck (the owner saw only My requests,
 * what was left of the admin's tiles).
 */
export const homeTilesCacheKey = (orgId: string, userId: string) => `home-tiles:${userId}:${orgId}`;

// `import.meta.client` is Nuxt's; plain vitest leaves it undefined, so fall
// back to "is there a window" (false on the server either way).
const onClient = () => import.meta.client ?? typeof window !== "undefined";

/** The read in flight (or done), for a caller that must wait for the account's answer. */
let accountRead: Promise<void> = Promise.resolve();

/**
 * The account's app_prefs, read once per session and shared. `null` until it
 * arrives, and stays `null` when the field is unavailable or the read fails
 * (the device caches stand).
 */
export function useAccountAppPrefs() {
  const prefs = useState<AppPrefs | null>("app-prefs:account", () => null);
  const pulled = useState<boolean>("app-prefs:pulled", () => false);
  const settled = useState<boolean>("app-prefs:settled", () => false);
  /** Whose prefs these are, when a caller said. */
  const owner = useState<string | null>("app-prefs:owner", () => null);
  /** The person's language (directus_users.language, the app's short code), from the same read. */
  const language = useState<string | null>("app-prefs:language", () => null);

  /**
   * Read once per person. A caller that knows who is signed in passes them: a
   * different person (signed out and in again without a reload) drops the held
   * prefs and reads theirs, and a reply that lands after the switch is
   * discarded, so one account's layout is never applied to the next.
   */
  function load(forUser?: string | null) {
    if (!onClient()) return;
    if (forUser && forUser !== owner.value) {
      // A first read made before anyone said whose it is was this session's
      // person's: adopt it rather than read twice.
      if (owner.value !== null) {
        prefs.value = null;
        language.value = null;
        settled.value = false;
        pulled.value = false;
      }
      owner.value = forUser;
    }
    if (pulled.value) return;
    pulled.value = true;
    const asked = owner.value;
    accountRead = $fetch<{ available?: boolean; prefs?: AppPrefs; language?: string | null }>("/api/user/app-prefs")
      .then((res) => {
        if (owner.value !== asked) return;
        if (res?.available) {
          prefs.value = res.prefs ?? {};
          language.value = res.language ?? null;
        }
      })
      .catch(() => {
        // Signed out, offline, or the route is unavailable: the caches stand.
      })
      .finally(() => {
        if (owner.value === asked) settled.value = true;
      });
  }

  /** Resolves once the current read has answered (at once when there is none). Never rejects. */
  const ready = () => accountRead;

  return { prefs, language, settled, load, ready };
}

function readCache(orgId: string, userId: string | null | undefined): SavedLayout | null {
  if (!onClient() || !userId) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(homeTilesCacheKey(orgId, userId)) || "null") as SavedLayout | null;
    if (!raw || !Array.isArray(raw.tiles)) return null;
    return { tiles: raw.tiles, roles: Array.isArray(raw.roles) ? raw.roles : [] };
  } catch {
    return null;
  }
}

function writeCache(orgId: string, userId: string | null | undefined, layout: SavedLayout) {
  if (!onClient() || !userId) return;
  try {
    localStorage.setItem(homeTilesCacheKey(orgId, userId), JSON.stringify({ tiles: layout.tiles, roles: layout.roles }));
  } catch {
    // Storage full or blocked: the account copy still holds it.
  }
}

export interface HomeTiles {
  /** The layout on screen: ordered, allowed, at most six. */
  tiles: ComputedRef<TileKey[]>;
  /** The catalog for these hats (`tilesFor`): sheet rows, allowed keys, defaults. */
  offer: ComputedRef<TileOffer>;
  /** Edit mode (the row's Edit tiles / Done). */
  editing: Ref<boolean>;
  atCap: ComputedRef<boolean>;
  /** The account's layout has arrived, or its read has finished. */
  ready: ComputedRef<boolean>;
  /** Add a tile at the end. False when at the cap, not allowed, or already there. */
  add: (key: TileKey) => boolean;
  /** Remove a tile; returns an undo that puts the previous order back. */
  remove: (key: TileKey) => () => void;
  move: (from: number, to: number) => void;
  setOrder: (keys: readonly TileKey[]) => void;
  /** Send a pending save now. */
  flush: (opts?: { keepalive?: boolean }) => void;
}

export function useHomeTiles(
  orgId: MaybeRefOrGetter<string | null | undefined>,
  roles: MaybeRefOrGetter<HomeRole[]>,
  ctx: MaybeRefOrGetter<TileContext> = {},
  /** Whose layout: the device cache is kept per person. Without one, no cache. */
  userId: MaybeRefOrGetter<string | null | undefined> = null,
): HomeTiles {
  const account = useAccountAppPrefs();
  const offer = computed(() => tilesFor(toValue(roles), toValue(ctx)));
  const editing = ref(false);

  /** The layout before merge: the cache, then the account, then the person's edits. */
  const saved = ref<SavedLayout | null>(null);
  /** The person changed something on this page for this org: the account no longer wins. */
  let edited = false;
  const fromAccount = ref(false);

  const tiles = computed(() => mergeLayout(saved.value, offer.value, toValue(roles)));
  const atCap = computed(() => tiles.value.length >= TILE_CAP);
  const ready = computed(() => fromAccount.value || account.settled.value);

  // ── Saving ──────────────────────────────────────────────────────────────
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { orgId: string; tiles: TileKey[] } | null = null;

  function flush(opts: { keepalive?: boolean } = {}) {
    if (timer) clearTimeout(timer);
    timer = null;
    const body = pending;
    pending = null;
    if (!body || !onClient()) return;
    $fetch<{ ok?: boolean; prefs?: AppPrefs }>("/api/user/app-prefs", {
      method: "PATCH",
      body: { home: body },
      ...(opts.keepalive ? { keepalive: true } : {}),
    })
      .then((res) => {
        if (res?.prefs) account.prefs.value = res.prefs;
      })
      .catch(() => {
        // Offline or unavailable: the cache keeps the layout for this device.
      });
  }

  function commit(next: readonly TileKey[]) {
    const id = toValue(orgId);
    const keys = cleanTiles(next);
    edited = true;
    saved.value = { tiles: keys, roles: [...toValue(roles)] };
    if (!id) return;
    writeCache(id, toValue(userId), saved.value);
    pending = { orgId: id, tiles: keys };
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => flush(), HOME_TILES_SAVE_DELAY);
  }

  // ── Loading ─────────────────────────────────────────────────────────────
  function applyAccount(id: string) {
    const entry = account.prefs.value?.home?.orgs?.[id];
    if (!entry || edited) return;
    saved.value = { tiles: [...entry.tiles], roles: [...(entry.roles ?? [])] };
    fromAccount.value = true;
    writeCache(id, toValue(userId), saved.value);
  }

  watch(
    () => [toValue(orgId), toValue(userId)] as const,
    ([id], prev) => {
      // A save for the community being left goes now, not into the next one.
      if (prev?.[0] && prev[0] !== id) flush();
      edited = false;
      fromAccount.value = false;
      // A different person drops the held prefs before anything is applied.
      account.load(toValue(userId));
      saved.value = id ? readCache(id, toValue(userId)) : null;
      if (id) applyAccount(id);
    },
    { immediate: true },
  );
  watch(account.prefs, () => {
    const id = toValue(orgId);
    if (id) applyAccount(id);
  });

  // ── Flushing on the way out ─────────────────────────────────────────────
  if (onClient()) {
    const onHide = () => flush({ keepalive: true });
    window.addEventListener("pagehide", onHide);
    if (getCurrentScope()) {
      onScopeDispose(() => {
        window.removeEventListener("pagehide", onHide);
        flush();
      });
    }
  }

  // ── Edits ───────────────────────────────────────────────────────────────
  function add(key: TileKey): boolean {
    const now = tiles.value;
    if (now.length >= TILE_CAP || now.includes(key) || !offer.value.allowed.has(key)) return false;
    commit([...now, key]);
    return true;
  }

  function remove(key: TileKey): () => void {
    const previous = [...tiles.value];
    if (!previous.includes(key)) return () => {};
    commit(previous.filter((k) => k !== key));
    return () => commit(previous);
  }

  function setOrder(keys: readonly TileKey[]) {
    commit(keys.filter((k) => offer.value.allowed.has(k)));
  }

  function move(from: number, to: number) {
    const next = [...tiles.value];
    if (from < 0 || from >= next.length || from === to) return;
    const [item] = next.splice(from, 1);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, item!);
    commit(next);
  }

  return { tiles, offer, editing, atCap, ready, add, remove, move, setOrder, flush };
}
