<!--
  ConnectionsCameraGrid — the Cameras tab of Building access
  (docs/spec-connections.md, "Pages"): a grid of the community's cameras with
  their latest snapshots.

  Every request logs a view: the list (`camera_list`) and each snapshot
  (`camera_snapshot`, the camera's id as subject). So they are read when the
  tab opens and when Refresh is pressed, never on a timer. Live
  (`camera_live`) asks for the vendor's player link and opens it in a new
  tab: no video passes through HOA Connect.

  Snapshots are fetched as Blobs (not <img src>) so a refusal is a sentence,
  a few at a time, and their object URLs are revoked when replaced or when
  the tab goes away.
-->
<script setup lang="ts">
import type { Camera } from "#core/shared/connections/categories";
import type { ConnectionError } from "#core/app/composables/useConnections";

defineProps<{ admin: boolean }>();
const emit = defineEmits<{ hidden: [] }>();
const api = useConnections();

/** Snapshots read at once; the rest wait their turn. */
const SNAPSHOTS_AT_ONCE = 4;

interface Shot {
  url: string | null;
  loading: boolean;
  /** Our sentence when this camera's snapshot was refused. */
  error: string | null;
}

const cameras = ref<Camera[] | null>(null);
const liveOffered = ref(false);
const error = ref<ConnectionError | null>(null);
const loading = ref(false);
const shots = reactive<Record<string, Shot>>({});
const liveError = ref<string | null>(null);
const opening = ref<string | null>(null);
const readAt = ref<Date | null>(null);
/** Bumped on each load, so a slow snapshot from an older load is dropped. */
let generation = 0;

function dropShots() {
  for (const id of Object.keys(shots)) {
    const url = shots[id]?.url;
    if (url) URL.revokeObjectURL(url);
    delete shots[id];
  }
}

async function snapshot(id: string, gen: number) {
  const shot = (shots[id] ??= { url: null, loading: true, error: null });
  shot.loading = true;
  shot.error = null;
  try {
    const blob = await api.cameraSnapshot(id);
    if (gen !== generation) return;
    if (shot.url) URL.revokeObjectURL(shot.url);
    shot.url = URL.createObjectURL(blob);
  } catch (e) {
    if (gen !== generation) return;
    const err = connectionErrorOf(e, "The snapshot could not be loaded.");
    if (err.hidden) return emit("hidden");
    if (shot.url) URL.revokeObjectURL(shot.url);
    shot.url = null;
    shot.error = err.reason === "no_snapshot" ? "No image right now." : err.message;
  } finally {
    if (gen === generation) shot.loading = false;
  }
}

async function load() {
  const gen = ++generation;
  loading.value = true;
  error.value = null;
  liveError.value = null;
  try {
    const answer = await api.cameras();
    if (gen !== generation) return;
    cameras.value = answer.cameras;
    liveOffered.value = answer.live;
    readAt.value = new Date();
    const online = answer.cameras.filter((c) => c.online).map((c) => c.id);
    // Keep the last image on screen until its new one arrives.
    for (const id of Object.keys(shots)) {
      if (online.includes(id)) continue;
      const url = shots[id]?.url;
      if (url) URL.revokeObjectURL(url);
      delete shots[id];
    }
    for (const id of online) {
      const shot = (shots[id] ??= { url: null, loading: true, error: null });
      shot.loading = true;
    }
    // A few at a time: each one is a provider read and a logged view.
    const queue = [...online];
    await Promise.all(
      Array.from({ length: Math.min(SNAPSHOTS_AT_ONCE, queue.length) }, async () => {
        for (let id = queue.shift(); id; id = queue.shift()) await snapshot(id, gen);
      })
    );
  } catch (e) {
    if (gen !== generation) return;
    const err = connectionErrorOf(e, "The cameras could not be loaded.");
    if (err.hidden) return emit("hidden");
    error.value = err;
  } finally {
    if (gen === generation) loading.value = false;
  }
}

/**
 * Open the vendor's player. The tab is opened at the click (so no popup
 * blocker stops it) and pointed at the link once it arrives.
 */
async function openLive(cam: Camera) {
  liveError.value = null;
  opening.value = cam.id;
  const win = window.open("", "_blank");
  try {
    const { url } = await api.cameraLive(cam.id);
    if (win) {
      win.opener = null;
      win.location.href = url;
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  } catch (e) {
    win?.close();
    const err = connectionErrorOf(e, "Live view could not be opened.");
    if (err.hidden) return emit("hidden");
    liveError.value = `${cam.name}: ${err.reason === "no_live" ? "live view isn't available for this camera." : err.message}`;
  } finally {
    opening.value = null;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  generation++;
  dropShots();
});

const readAtText = computed(() => (readAt.value ? readAt.value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null));
</script>

<template>
  <section class="space-y-4" aria-label="Cameras" data-testid="access-cameras">
    <div class="flex flex-wrap items-center gap-2">
      <AppButton variant="outline" size="sm" :disabled="loading" data-testid="cameras-refresh" @click="load()">
        <Icon name="lucide:refresh-cw" class="size-4 mr-1.5" :class="{ 'animate-spin': loading }" aria-hidden="true" />
        {{ loading ? "Refreshing…" : "Refresh" }}
      </AppButton>
      <span v-if="readAtText && !error" class="text-xs t-text-muted">Snapshots from {{ readAtText }}</span>
      <p class="text-xs t-text-muted sm:ml-auto" data-testid="cameras-logged">
        <Icon name="lucide:scroll-text" class="size-3.5 inline -mt-0.5 mr-1" aria-hidden="true" />Opening a camera is logged.
      </p>
    </div>
    <p v-if="liveError" class="text-sm text-destructive" role="alert">{{ liveError }}</p>

    <ConnectionsAccessRefusal v-if="error" :error="error" :admin="admin" category="cameras" @retry="load()" />
    <div v-else-if="!cameras" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading cameras" /></div>
    <div v-else-if="!cameras.length" class="ios-card">
      <AppEmptyState icon="lucide:cctv" title="No cameras" description="The camera system lists no cameras." size="sm" />
    </div>
    <ul v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" :aria-busy="loading" data-testid="cameras-grid">
      <li v-for="c in cameras" :key="c.id" class="ios-card overflow-hidden" :data-camera="c.id" :data-online="c.online">
        <div class="relative aspect-video bg-black/5 dark:bg-white/5 flex items-center justify-center">
          <img v-if="shots[c.id]?.url" :src="shots[c.id]!.url!" :alt="`Latest snapshot from ${c.name}`" class="absolute inset-0 size-full object-cover" />
          <span v-else-if="c.online && shots[c.id]?.loading" class="spinner-ios" role="status" :aria-label="`Loading ${c.name}`" />
          <p v-else class="px-4 text-center text-sm t-text-muted">
            <Icon :name="c.online ? 'lucide:image-off' : 'lucide:video-off'" class="size-5 mx-auto mb-1 block" aria-hidden="true" />
            {{ !c.online ? "Offline" : shots[c.id]?.error ?? "No image right now." }}
          </p>
        </div>
        <div class="px-4 py-3 flex items-center gap-3">
          <span class="size-2 rounded-full shrink-0" :class="c.online ? 'bg-emerald-500' : 'bg-zinc-400'" aria-hidden="true" />
          <span class="text-sm font-medium t-text truncate">{{ c.name }}</span>
          <span class="sr-only">{{ c.online ? "online" : "offline" }}</span>
          <AppButton
            v-if="liveOffered && c.online"
            variant="outline"
            size="sm"
            class="ml-auto"
            :disabled="opening === c.id"
            :aria-label="`Open live view of ${c.name} in a new tab`"
            data-testid="camera-live"
            @click="openLive(c)"
          >
            <Icon name="lucide:external-link" class="size-4 mr-1.5" aria-hidden="true" />
            {{ opening === c.id ? "Opening…" : "Live" }}
          </AppButton>
        </div>
      </li>
    </ul>
    <p v-if="cameras?.length && !liveOffered" class="text-xs t-text-muted">Live view opens in your camera system's own player; this connection has none.</p>
  </section>
</template>
