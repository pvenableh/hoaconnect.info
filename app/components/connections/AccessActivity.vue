<!--
  ConnectionsAccessActivity — the Activity tab of Building access
  (docs/spec-connections.md, "Pages"): door events, newest first.

  Each page is one request and one logged view (`event_list`). Filters (door,
  result) start over from the newest; "Load more" follows `next`. The routes
  filter after the provider answers, so a filtered page can be short or empty
  with more still to come: the page says so and keeps "Load more".

  The door filter's list (GET doors, logged as `door_list`) is read only when
  the filter is opened, never with the tab. An entry's photo is fetched only
  when its button is pressed (logged as `event_photo`), with where its page
  started in the feed (`near`), so a provider without a single-event read can
  find it again.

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
    if (!more) nearOf.clear();
    for (const e of res.events) nearOf.set(e.id, (page - 1) * PER_PAGE);
    events.value = more ? [...events.value, ...res.events] : res.events;
    next.value = res.next;
    source.value = res.connection;
    lastPageEmpty.value = res.events.length === 0;
    loadedOnce.value = true;
  } catch (e) {
    if (mine !== seq) return;
    const err = connectionErrorOf(e, "Door activity could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  } finally {
    if (mine === seq) loading.value = false;
  }
}
onMounted(() => load());
watch([door, result], () => load());

const filtered = computed(() => door.value !== ALL || result.value !== ALL);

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

// ── The photo, on click only ────────────────────────────────────────────────
const photoFor = ref<AccessEvent | null>(null);
const photoOpen = ref(false);
const photoUrl = ref<string | null>(null);
const photoError = ref<string | null>(null);
const photoLoading = ref(false);

function dropPhoto() {
  if (photoUrl.value) URL.revokeObjectURL(photoUrl.value);
  photoUrl.value = null;
}
async function fetchPhoto() {
  if (!photoFor.value) return;
  dropPhoto();
  photoError.value = null;
  photoLoading.value = true;
  try {
    const blob = await api.eventPhoto(photoFor.value.id, nearOf.get(photoFor.value.id) ?? null);
    photoUrl.value = URL.createObjectURL(blob);
  } catch (e) {
    const err = connectionErrorOf(e, "The photo could not be opened.");
    if (err.hidden) return emit("hidden");
    photoError.value = err.reason === "no_photo" ? "This entry has no photo." : err.message;
  } finally {
    photoLoading.value = false;
  }
}
function openPhoto(e: AccessEvent) {
  photoFor.value = e;
  photoOpen.value = true;
  void fetchPhoto();
}
watch(photoOpen, (open) => {
  if (!open) dropPhoto();
});
onBeforeUnmount(dropPhoto);

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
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
</script>

<template>
  <section class="space-y-4" aria-label="Door activity" data-testid="access-activity">
    <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      <Select v-model="door" @update:open="onDoorOpen">
        <AppSelectTrigger class="w-full sm:w-52 rounded-full" aria-label="Door" data-testid="access-door-filter"><SelectValue /></AppSelectTrigger>
        <AppSelectContent>
          <SelectItem :value="ALL">Every door</SelectItem>
          <SelectItem v-for="d in doorOptions" :key="d.id" :value="d.id">{{ d.name }}</SelectItem>
        </AppSelectContent>
      </Select>
      <Select v-model="result">
        <AppSelectTrigger class="w-full sm:w-44 rounded-full" aria-label="Result" data-testid="access-result-filter"><SelectValue /></AppSelectTrigger>
        <AppSelectContent>
          <SelectItem :value="ALL">Any result</SelectItem>
          <SelectItem value="granted">Let in</SelectItem>
          <SelectItem value="denied">Refused</SelectItem>
          <SelectItem value="motion">Motion</SelectItem>
        </AppSelectContent>
      </Select>
      <p class="col-span-2 text-xs t-text-muted sm:ml-auto">
        <Icon name="lucide:scroll-text" class="size-3.5 inline -mt-0.5 mr-1" aria-hidden="true" />Opening a photo is logged.
      </p>
    </div>
    <p v-if="doorsError" class="text-sm text-destructive" role="alert">{{ doorsError }}</p>

    <ConnectionsAccessRefusal v-if="error" :error="error" :admin="admin" @retry="load()" />

    <div v-else-if="!loadedOnce" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading door activity" /></div>

    <template v-else>
      <ul v-if="events.length" class="ios-card divide-y" :aria-busy="loading" data-testid="access-events">
        <li v-for="e in events" :key="e.id" class="px-4 py-3 flex items-center gap-3" :data-event="e.id" :data-result="e.result">
          <span
            class="size-9 shrink-0 rounded-full flex items-center justify-center"
            :class="resultOf(e.result).tone"
            :aria-label="resultOf(e.result).text"
            role="img"
          >
            <Icon :name="resultOf(e.result).icon" class="size-4" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-sm t-text truncate">
              <span class="font-medium">{{ e.person?.name ?? (e.result === "motion" ? "Someone at the door" : "Unknown person") }}</span>
              <span v-if="e.unit" class="t-text-muted" data-testid="access-event-unit"> · Unit {{ e.unit.number }}</span>
              <span class="t-text-muted"> · {{ e.door }}</span>
            </p>
            <p class="text-xs t-text-muted">
              {{ when(e.at) }} · {{ methodText(e.method) }} · {{ resultOf(e.result).text }}
            </p>
          </div>
          <AppButton v-if="e.hasPhoto" size="sm" variant="ghost" :aria-label="`Open the photo of this entry at ${e.door}`" :data-photo="e.id" @click="openPhoto(e)">
            <Icon name="lucide:image" class="size-4 mr-1" />
            Photo
          </AppButton>
        </li>
      </ul>
      <div v-else-if="!next" class="ios-card">
        <AppEmptyState
          icon="lucide:door-open"
          :title="filtered ? 'Nothing matches' : 'No door activity yet'"
          :description="filtered ? 'No entry matches these filters.' : 'Entries show here as people come and go.'"
          size="sm"
        />
      </div>

      <div v-if="next" class="flex flex-col items-center gap-2">
        <p v-if="filtered && lastPageEmpty" class="text-sm t-text-muted text-center">
          Nothing matched in the last stretch of activity. Load more to look further back.
        </p>
        <AppButton variant="outline" :disabled="loading" data-testid="access-load-more" @click="load(true)">
          {{ loading ? "Loading…" : "Load more" }}
        </AppButton>
      </div>
      <p v-if="source?.label" class="text-xs t-text-muted text-center">From {{ source.label }}</p>
    </template>

    <AppBottomSheet v-model:open="photoOpen" title="Entry photo" :description="photoFor ? `${photoFor.person?.name ?? 'Unknown person'} · ${photoFor.door} · ${when(photoFor.at)}` : ''" size="sm">
      <div class="py-4 space-y-3" data-testid="access-photo">
        <div v-if="photoLoading" class="py-12 flex justify-center"><span class="spinner-ios" role="status" aria-label="Opening the photo" /></div>
        <div v-else-if="photoError" class="space-y-3" role="alert">
          <p class="text-sm text-destructive">{{ photoError }}</p>
          <AppButton v-if="photoError !== 'This entry has no photo.'" variant="outline" size="sm" @click="fetchPhoto">Try again</AppButton>
        </div>
        <img v-else-if="photoUrl" :src="photoUrl" alt="The photo taken at this entry" class="w-full rounded-xl t-bg-subtle object-contain max-h-[60dvh]" />
        <p class="text-xs t-text-muted flex items-center gap-1">
          <Icon name="lucide:scroll-text" class="size-3.5" aria-hidden="true" />
          Opening a photo is logged, with your name and the time.
        </p>
      </div>
    </AppBottomSheet>
  </section>
</template>
