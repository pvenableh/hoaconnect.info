<!--
  ConnectionsAccessActivity — the Activity tab of Building access
  (docs/spec-connections.md, "Pages"): door events as a feed, newest first.

  The feed: one card with a header (how many entries are shown, when it was
  last read, Refresh, a search field and the door and result filters) over the
  entries. Each entry leads with its photo tile, then how long ago, who, and
  chips for the door, the result and how they came in.

  Each page is one request and one logged view (`event_list`). Scrolling to
  the end reads the next page; nothing reads on a timer, so "Updated" says how
  old the feed is and Refresh reads it again. Filters (door, result) start
  over from the newest. The routes filter after the provider answers, so a
  filtered page can be short or empty with more still to come: the page says
  so and reads on only when asked ("Load more").

  Search looks through the entries already loaded (name, unit, door, result,
  method). It never reads further by itself: "Load more" does.

  The door filter's list (GET doors, logged as `door_list`) is read only when
  the filter is opened, never with the tab.

  Photos show with the feed: each entry that has one fetches it as its page
  arrives, a few at a time. The page's own logged view covers them (`feed=1`
  on the photo route), so there is one row per page of the feed and none per
  photo. Each read carries where its page started in the feed (`near`), so a
  provider without a single-event read can find it again. Pressing a photo
  opens it larger from what was already fetched. Photos are dropped when the
  page is left.

  Each entry with a person shows their unit, matched to the community's
  (docs/spec-connections.md, "Units and members").

  Results: let in, refused, and motion (a reader saw someone; nobody tried to
  come in), each with its own colour and words.
-->
<script setup lang="ts">
import type { AccessEvent, AccessDoor, AccessResult } from "#core/shared/connections/categories";
import type { LinkedAccessEvent } from "#core/shared/connections/roster";
import type { AccessSource, ConnectionError } from "#core/app/composables/useConnections";

defineProps<{ admin: boolean }>();
const emit = defineEmits<{ hidden: [] }>();
const api = useConnections();

const PER_PAGE = 25;
const ALL = "all";
const door = ref(ALL);
const result = ref(ALL);
const events = ref<LinkedAccessEvent[]>([]);
const next = ref<string | null>(null);
const source = ref<AccessSource | null>(null);
const loading = ref(false);
const error = ref<ConnectionError | null>(null);
const loadedOnce = ref(false);
const lastPageEmpty = ref(false);
const updatedAt = ref<Date | null>(null);
/** Each event's page start in the feed, for the photo route's `near`. */
const nearOf = new Map<string, number>();

let seq = 0;
async function load(more = false) {
  const mine = ++seq;
  loading.value = true;
  error.value = null;
  try {
    const res = await api.events({
      perPage: PER_PAGE,
      cursor: more ? next.value : null,
      door: door.value === ALL ? null : door.value,
      result: result.value === ALL ? null : (result.value as AccessResult),
    });
    if (mine !== seq) return;
    const page = more ? Number(next.value) || 1 : 1;
    if (!more) {
      nearOf.clear();
      updatedAt.value = new Date();
    }
    for (const e of res.events) nearOf.set(e.id, (page - 1) * PER_PAGE);
    events.value = more ? [...events.value, ...res.events] : res.events;
    next.value = res.next;
    source.value = res.connection;
    lastPageEmpty.value = res.events.length === 0;
    loadedOnce.value = true;
    showPhotos(res.events);
  } catch (e) {
    if (mine !== seq) return;
    const err = connectionErrorOf(e, "Door activity could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  } finally {
    if (mine === seq) {
      loading.value = false;
      // A short page can leave the end of the feed on screen: read on.
      void nextTick(readOnIfInView);
    }
  }
}
onMounted(() => load());
watch([door, result], () => load());

const filtered = computed(() => door.value !== ALL || result.value !== ALL);

// ── Search: through what is loaded ──────────────────────────────────────────
const query = ref("");
const needle = computed(() => query.value.trim().toLowerCase());
const shown = computed(() => {
  const q = needle.value;
  if (!q) return events.value;
  return events.value.filter((e) =>
    [e.person?.name, e.unit ? `unit ${e.unit.number}` : "", e.door, resultOf(e.result).text, methodText(e.method)].some((s) => s?.toLowerCase().includes(q)),
  );
});

// ── Reading on at the end of the feed ───────────────────────────────────────
// Only the plain feed reads on by itself. With a filter or a search a page can
// match nothing, and reading on unasked could run through the whole history.
const sentinel = ref<HTMLElement | null>(null);
const readsOn = computed(() => !!next.value && !filtered.value && !needle.value && !error.value);
function readOnIfInView() {
  const el = sentinel.value;
  if (!el || !readsOn.value || loading.value) return;
  if (el.getBoundingClientRect().top < window.innerHeight + 300) void load(true);
}
useIntersectionObserver(sentinel, ([entry]) => entry?.isIntersecting && readOnIfInView(), { rootMargin: "300px" });

// ── Door filter: the list is read the first time the filter opens ───────────
const doors = ref<AccessDoor[] | null>(null);
const doorsError = ref<string | null>(null);
const seenDoors = computed(() => {
  const m = new Map<string, string>();
  for (const e of events.value) if (e.doorId) m.set(e.doorId, e.door);
  return [...m].map(([id, name]) => ({ id, name }));
});
const doorOptions = computed(() => doors.value ?? seenDoors.value);
async function onDoorOpen(open: boolean) {
  if (!open || doors.value) return;
  try {
    doors.value = (await api.doors()).doors;
  } catch (e) {
    const err = connectionErrorOf(e, "The doors could not be loaded.");
    if (err.hidden) return emit("hidden");
    doorsError.value = err.message;
  }
}

// ── Photos, shown with the feed ─────────────────────────────────────────────
// Fetched as each page arrives, four at a time, and kept as object URLs until
// the page is left. The feed page's own view row covers them.
const PHOTOS_AT_ONCE = 4;
const photos = reactive(new Map<string, string>());
const photoFailed = reactive(new Map<string, string>());
const waiting: AccessEvent[] = [];
const asked = new Set<string>();
let fetching = 0;
let left = false;

function showPhotos(list: readonly AccessEvent[]) {
  for (const e of list) {
    if (!e.hasPhoto || asked.has(e.id)) continue;
    asked.add(e.id);
    waiting.push(e);
  }
  pump();
}
function pump() {
  while (!left && fetching < PHOTOS_AT_ONCE && waiting.length) {
    const e = waiting.shift()!;
    fetching++;
    void fetchPhoto(e).finally(() => {
      fetching--;
      pump();
    });
  }
}
async function fetchPhoto(e: AccessEvent) {
  photoFailed.delete(e.id);
  try {
    const blob = await api.eventPhoto(e.id, nearOf.get(e.id) ?? null);
    if (left) return;
    photos.set(e.id, URL.createObjectURL(blob));
  } catch (err) {
    const said = connectionErrorOf(err, "The photo could not be loaded.");
    if (said.hidden) {
      left = true;
      waiting.length = 0;
      return emit("hidden");
    }
    photoFailed.set(e.id, said.reason === "no_photo" ? "This entry has no photo." : said.message);
  }
}

// Pressing a photo opens it larger, from what the feed already fetched.
const photoFor = ref<AccessEvent | null>(null);
const photoOpen = ref(false);
const photoUrl = computed(() => (photoFor.value ? (photos.get(photoFor.value.id) ?? null) : null));
const photoError = computed(() => (photoFor.value ? (photoFailed.get(photoFor.value.id) ?? null) : null));
function openPhoto(e: AccessEvent) {
  photoFor.value = e;
  photoOpen.value = true;
  if (photoFailed.has(e.id)) void fetchPhoto(e);
}
onBeforeUnmount(() => {
  left = true;
  waiting.length = 0;
  for (const url of photos.values()) URL.revokeObjectURL(url);
  photos.clear();
});

// ── Words ───────────────────────────────────────────────────────────────────
/** The clock, in milliseconds, ticking every 15 seconds. */
const now = ref(Date.now());
useIntervalFn(() => (now.value = Date.now()), 15_000);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** "5 min ago": how long since, against a clock that ticks. */
function ago(at: string | Date): string {
  const then = typeof at === "string" ? new Date(at) : at;
  const mins = Math.floor((now.value - then.getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric", year: then.getFullYear() === new Date(now.value).getFullYear() ? undefined : "numeric" });
}
const METHOD: Record<string, string> = {
  face: "Face",
  pin: "PIN",
  mobile: "Phone",
  card: "Card",
  fob: "Fob",
  remote: "Remote unlock",
  exit: "Exit button",
  visitor: "Visitor",
  motion: "Camera",
};
const RESULT: Record<AccessResult, { text: string; icon: string; tone: string }> = {
  granted: { text: "Let in", icon: "lucide:door-open", tone: "bg-success/15 text-success" },
  denied: { text: "Refused", icon: "lucide:door-closed", tone: "bg-destructive/15 text-destructive" },
  motion: { text: "Motion", icon: "lucide:scan-eye", tone: "bg-muted text-muted-foreground" },
};
const resultOf = (r: AccessResult) => RESULT[r] ?? RESULT.denied;
const methodText = (m: string) => METHOD[m] ?? (m ? m.charAt(0).toUpperCase() + m.slice(1) : "—");
const nameOf = (e: AccessEvent) => e.person?.name ?? (e.result === "motion" ? "Someone at the door" : "Unknown person");
</script>

<template>
  <section class="space-y-4" aria-label="Door activity" data-testid="access-activity">
    <div class="ios-card overflow-hidden">
      <header class="px-4 py-3 space-y-3 border-b t-border">
        <div class="flex items-center gap-2">
          <h2 class="type-section t-text">Activity feed</h2>
          <p v-if="loadedOnce" class="ml-auto text-right type-meta t-text-muted leading-tight" data-testid="access-feed-count">
            {{ shown.length }} of {{ events.length }} loaded
            <span v-if="updatedAt" class="block">Updated {{ ago(updatedAt).toLowerCase() }}</span>
          </p>
          <AppButton
            size="icon"
            variant="ghost"
            :class="loadedOnce ? '' : 'ml-auto'"
            :disabled="loading"
            aria-label="Read the feed again"
            data-testid="access-refresh"
            @click="load()"
          >
            <Icon name="lucide:refresh-cw" class="size-4" :class="loading ? 'animate-spin' : ''" />
          </AppButton>
        </div>
        <div class="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <div class="relative col-span-2 sm:flex-1 sm:min-w-0">
            <label class="sr-only" for="access-feed-search">Search the feed</label>
            <Icon name="lucide:search" class="size-4 t-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <AppInput
              id="access-feed-search"
              v-model="query"
              type="search"
              enterkeyhint="search"
              placeholder="Search by name, unit, door or result"
              class="pl-9 rounded-full"
              data-testid="access-search"
            />
          </div>
          <Select v-model="door" @update:open="onDoorOpen">
            <AppSelectTrigger class="w-full sm:w-44 rounded-full" aria-label="Door" data-testid="access-door-filter"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">Every door</SelectItem>
              <SelectItem v-for="d in doorOptions" :key="d.id" :value="d.id">{{ d.name }}</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="result">
            <AppSelectTrigger class="w-full sm:w-36 rounded-full" aria-label="Result" data-testid="access-result-filter"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">Any result</SelectItem>
              <SelectItem value="granted">Let in</SelectItem>
              <SelectItem value="denied">Refused</SelectItem>
              <SelectItem value="motion">Motion</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <p v-if="doorsError" class="text-sm text-destructive" role="alert">{{ doorsError }}</p>
      </header>

      <div v-if="error" class="p-4"><ConnectionsAccessRefusal :error="error" :admin="admin" @retry="load()" /></div>

      <div v-else-if="!loadedOnce" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading door activity" /></div>

      <template v-else>
        <ul v-if="shown.length" class="divide-y" :aria-busy="loading" data-testid="access-events">
          <li v-for="e in shown" :key="e.id" class="p-4 flex gap-4" :data-event="e.id" :data-result="e.result">
            <!-- allow-raw-button: the entry's photo tile, a square that is the photo -->
            <button
              v-if="e.hasPhoto"
              type="button"
              class="access-tile access-tile--photo"
              :aria-label="`Open the photo of ${nameOf(e)} at ${e.door}`"
              :data-photo="e.id"
              @click="openPhoto(e)"
            >
              <img v-if="photos.get(e.id)" :src="photos.get(e.id)" alt="" class="size-full object-cover" />
              <template v-else-if="photoFailed.has(e.id)">
                <Icon name="lucide:image-off" class="size-5" aria-hidden="true" />
                <span>Try again</span>
              </template>
              <span v-else class="size-full animate-pulse t-bg-subtle" role="status" aria-label="Loading the photo" />
            </button>
            <span v-else class="access-tile" aria-hidden="true"><Icon :name="resultOf(e.result).icon" class="size-6 opacity-40" /></span>

            <div class="min-w-0 flex-1 space-y-2">
              <p class="text-xs t-text-muted">
                <span class="font-medium t-text">{{ ago(e.at) }}</span>
                <span> · {{ when(e.at) }}</span>
              </p>
              <p class="text-sm font-semibold t-text truncate">
                {{ nameOf(e) }}
                <span v-if="e.unit" class="font-normal t-text-muted" data-testid="access-event-unit"> · Unit {{ e.unit.number }}</span>
              </p>
              <div class="flex flex-wrap gap-1.5">
                <span class="access-chip bg-muted text-muted-foreground">{{ e.door }}</span>
                <span class="access-chip" :class="resultOf(e.result).tone">
                  <Icon :name="resultOf(e.result).icon" class="size-3.5" aria-hidden="true" />{{ resultOf(e.result).text }}
                </span>
                <span class="access-chip bg-muted text-muted-foreground">{{ methodText(e.method) }}</span>
              </div>
            </div>
          </li>
        </ul>
        <AppEmptyState
          v-else-if="needle && events.length"
          variant="search"
          icon="lucide:search"
          title="Nothing matches"
          :description="next ? 'No loaded entry matches. Load more to look further back.' : 'No entry matches this search.'"
          size="sm"
        />
        <AppEmptyState
          v-else-if="!next"
          icon="lucide:door-open"
          :title="filtered ? 'Nothing matches' : 'No door activity yet'"
          :description="filtered ? 'No entry matches these filters.' : 'Entries show here as people come and go.'"
          size="sm"
        />

        <div v-if="next" ref="sentinel" class="p-4 flex flex-col items-center gap-2 border-t t-border">
          <p v-if="filtered && lastPageEmpty" class="text-sm t-text-muted text-center">
            Nothing matched in the last stretch of activity. Load more to look further back.
          </p>
          <span v-if="readsOn && loading" class="spinner-ios" role="status" aria-label="Loading more activity" />
          <AppButton v-else variant="outline" :disabled="loading" data-testid="access-load-more" @click="load(true)">
            {{ loading ? "Loading…" : "Load more" }}
          </AppButton>
        </div>
        <p v-else-if="events.length && !needle" class="p-4 text-center text-xs t-text-muted border-t t-border">End of the activity feed</p>
      </template>
    </div>

    <p class="text-xs t-text-muted text-center">
      <Icon name="lucide:scroll-text" class="size-3.5 inline -mt-0.5 mr-1" aria-hidden="true" />Each page of the feed you read is logged, with its photos.
      <template v-if="source?.label"> From {{ source.label }}.</template>
    </p>

    <AppBottomSheet v-model:open="photoOpen" title="Entry photo" :description="photoFor ? `${nameOf(photoFor)} · ${photoFor.door} · ${when(photoFor.at)}` : ''" size="sm">
      <div class="py-4 space-y-3" data-testid="access-photo">
        <img v-if="photoUrl" :src="photoUrl" alt="The photo taken at this entry" class="w-full rounded-xl t-bg-subtle object-contain max-h-[60dvh]" />
        <div v-else-if="photoError" class="space-y-3" role="alert">
          <p class="text-sm text-destructive">{{ photoError }}</p>
          <AppButton v-if="photoFor && photoError !== 'This entry has no photo.'" variant="outline" size="sm" @click="fetchPhoto(photoFor)">Try again</AppButton>
        </div>
        <div v-else class="py-12 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the photo" /></div>
      </div>
    </AppBottomSheet>
  </section>
</template>

<style scoped>
/* The entry's leading tile: its photo, or the result's mark when it has none. */
.access-tile {
  flex-shrink: 0;
  width: 5rem;
  height: 5rem;
  /* allow-shape: a photo tile, square like the photo it shows */
  border-radius: 0.75rem;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  font-size: 0.6875rem;
  font-weight: 500;
  background: var(--muted);
  color: var(--muted-foreground);
}
.access-tile--photo {
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}
.access-tile--photo:hover {
  color: var(--foreground);
}
@media (min-width: 640px) {
  .access-tile {
    width: 6rem;
    height: 6rem;
  }
}
.access-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  border-radius: 9999px;
  padding: 0.125rem 0.5rem;
  font-size: 0.75rem;
  font-weight: 500;
}
</style>
