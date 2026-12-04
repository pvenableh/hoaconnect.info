<script setup lang="ts">
/**
 * A poll live slide in the viewer (docs/spec-meeting-presentations.md, "Live
 * slides: the poll kind"): the poll's title and options, and its counts as
 * bars once they may be shown (live-poll.ts decides).
 *
 * Reads GET /api/org/presentations/:id/live/:slideId when the slide becomes
 * the active one, then again every 10 s while it is active, the tab is visible
 * and the poll is open: one request per tick, the next tick timed from the
 * answer, so two never overlap. Whoever works meetings sees an open poll's
 * options only until they reveal (R, or the button); `revealed` is the
 * viewer's state and is never stored. A member sees what the polls page shows
 * them, with a link there to vote.
 *
 * The poll is a decision (docs/spec-decisions.md): a poll or a ballot, with
 * rich options (summary, tags, cost, first image) and its turnout always
 * shown. A ballot, or a poll whose results show after close, has no counts
 * until it closes and nothing to reveal; its slide shows options and turnout.
 */
import {
  LIVE_POLL_GONE,
  LIVE_SLIDE_REFRESH_MS,
  livePollNeedsReveal,
  livePollShare,
  livePollShowsCounts,
  shouldRefreshLiveSlide,
  type LivePollRead,
} from "#core/shared/presentations/live-poll";

const props = defineProps<{
  presentationId: string;
  slideId: string;
  orgId: string | null;
  /** The slide on screen. */
  active: boolean;
  revealed: boolean;
}>();
const emit = defineEmits<{ (e: "reveal"): void }>();

const { buildOrgPath } = useOrgNavigation();

const read = ref<LivePollRead | null>(null);
const failed = ref(false);
const loaded = ref(false);
const visible = ref(true);

let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let alive = true;

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function load() {
  if (inFlight || !props.orgId) return;
  inFlight = true;
  stop();
  try {
    read.value = await $fetch<LivePollRead>(`/api/org/presentations/${props.presentationId}/live/${props.slideId}`, {
      query: { orgId: props.orgId },
    });
    failed.value = false;
  } catch {
    // Keep what was on screen; with nothing yet, say so. The next tick tries again.
    failed.value = true;
  } finally {
    inFlight = false;
    loaded.value = true;
    schedule();
  }
}

/** The next read, if it is worth one. A failed read retries only while the slide would refresh. */
function schedule() {
  stop();
  if (!alive) return;
  const status = read.value?.poll?.status ?? (failed.value ? "open" : null);
  if (shouldRefreshLiveSlide({ active: props.active, visible: visible.value, status })) {
    timer = setTimeout(load, LIVE_SLIDE_REFRESH_MS);
  }
}

function onVisibility() {
  visible.value = document.visibilityState !== "hidden";
  // Back on the tab: read at once rather than show a stale count for up to 10 s.
  if (visible.value && props.active) void load();
  else stop();
}

watch(
  () => props.active,
  (now) => {
    if (now) void load();
    else stop();
  }
);

onMounted(() => {
  visible.value = document.visibilityState !== "hidden";
  document.addEventListener("visibilitychange", onVisibility);
  if (props.active) void load();
});
onBeforeUnmount(() => {
  alive = false;
  stop();
  document.removeEventListener("visibilitychange", onVisibility);
});

const poll = computed(() => read.value?.poll ?? null);
const showCounts = computed(() => livePollShowsCounts(read.value, props.revealed));
const needsReveal = computed(() => livePollNeedsReveal(read.value, props.revealed));
const results = computed(() => new Map((read.value?.tally?.results ?? []).map((r) => [r.optionId, r])));
const counts = computed(() => new Map([...results.value].map(([id, r]) => [id, r.count])));
const percent = (optionId: string) => livePollShare(results.value.get(optionId), read.value?.tally);
const turnout = computed(() => read.value?.tally?.turnout ?? "");
const isBallot = computed(() => poll.value?.kind === "ballot");
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 });
const viewer = computed(() => read.value?.viewer ?? null);
const memberLink = computed(() => !!poll.value && poll.value.status === "open" && !!viewer.value?.canVote && !viewer.value?.canWork);

const closesLabel = computed(() => {
  const at = poll.value?.closes_at;
  if (!at || poll.value?.status !== "open") return null;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  return `Closes ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
});
const statusLabel = computed(() => (poll.value?.status === "closed" ? "Closed" : poll.value?.status === "draft" ? "Draft" : "Open"));
</script>

<template>
  <div class="poll-slide" data-testid="poll-slide" :data-poll-status="poll?.status ?? 'none'">
    <div v-if="!loaded" class="poll-slide__state">
      <span class="spinner-ios" role="status" aria-label="Loading poll" />
    </div>

    <div v-else-if="read && !poll" class="poll-slide__state">
      <Icon name="lucide:vote" class="size-10" aria-hidden="true" />
      <p class="poll-slide__muted">{{ LIVE_POLL_GONE }}</p>
    </div>

    <div v-else-if="!read" class="poll-slide__state">
      <Icon name="lucide:wifi-off" class="size-10" aria-hidden="true" />
      <p class="poll-slide__muted">Couldn't load this poll. Trying again…</p>
    </div>

    <div v-else-if="poll" class="poll-slide__body">
      <p class="poll-slide__kicker text-sm">
        <Icon name="lucide:radio" class="size-4" aria-hidden="true" />
        <span>{{ isBallot ? "Ballot" : "Poll" }} · {{ statusLabel }}</span>
        <span v-if="closesLabel"> · {{ closesLabel }}</span>
      </p>
      <h2 class="poll-slide__title">{{ poll.title || "Untitled poll" }}</h2>

      <ol class="poll-slide__options" :aria-label="showCounts ? 'Results' : 'Options'">
        <li v-for="opt in poll.options" :key="opt.id" class="poll-slide__option">
          <div v-if="showCounts" class="poll-slide__bar" :style="{ width: `${percent(opt.id)}%` }" aria-hidden="true" />
          <img v-if="opt.image" :src="`${opt.image}?width=160&height=160&fit=cover`" alt="" class="poll-slide__thumb" loading="lazy" />
          <span class="poll-slide__label">
            {{ opt.label }}
            <span v-if="opt.summary" class="poll-slide__summary">{{ opt.summary }}</span>
            <span v-if="opt.tags?.length || opt.cost != null" class="poll-slide__meta text-sm">
              <span v-for="tag in opt.tags" :key="tag" class="poll-slide__tag">{{ tag }}</span>
              <span v-if="opt.cost != null">{{ money(opt.cost) }}<template v-if="opt.cost_note"> {{ opt.cost_note }}</template></span>
            </span>
          </span>
          <span v-if="showCounts" class="poll-slide__figure">
            {{ percent(opt.id) }}%
            <span class="poll-slide__count">{{ counts.get(opt.id) ?? 0 }}</span>
          </span>
        </li>
      </ol>

      <div class="poll-slide__foot text-base">
        <span aria-live="polite">{{ turnout }}</span>
        <AppButton
          v-if="needsReveal"
          variant="outline"
          class="poll-slide__reveal"
          aria-keyshortcuts="r"
          data-testid="poll-reveal"
          @click="emit('reveal')"
        >
          <Icon name="lucide:eye" class="size-4 mr-1.5" />
          Reveal results
          <kbd class="poll-slide__kbd text-xs">R</kbd>
        </AppButton>
        <NuxtLink v-if="memberLink" :to="buildOrgPath(`/polls/${poll!.id}`)" class="poll-slide__link">
          {{ viewer?.voted ? "Change your vote in Decisions" : "Vote in Decisions" }}
        </NuxtLink>
      </div>
      <p v-if="failed" class="poll-slide__muted poll-slide__note text-sm" role="status">Couldn't refresh. Showing the last count.</p>
    </div>
  </div>
</template>

<style scoped>
/* On the viewer's black stage: white text, no theme tokens (see the viewer page). */
.poll-slide {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
}
.poll-slide__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  text-align: center;
}
.poll-slide__body {
  width: min(56rem, 100%);
}
.poll-slide__kicker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: color-mix(in srgb, white 70%, transparent);
}
.poll-slide__title {
  margin-top: 0.5rem;
  /* allow-type-px: a projector slide; the title scales with the screen, not the app's type scale */
  font-size: clamp(1.5rem, 4vw, 3rem);
  font-weight: 700;
  line-height: 1.15;
  color: white;
}
.poll-slide__options {
  margin-top: clamp(1rem, 3vh, 2rem);
  display: grid;
  gap: 0.75rem;
}
.poll-slide__option {
  position: relative;
  display: flex;
  align-items: center;
  gap: 1rem;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, white 28%, transparent);
  border-radius: 0.875rem;
  padding: clamp(0.625rem, 1.8vh, 1rem) 1.125rem;
  /* allow-type-px: a projector slide; options scale with the screen */
  font-size: clamp(1rem, 2.2vw, 1.5rem);
}
.poll-slide__bar {
  position: absolute;
  inset: 0 auto 0 0;
  background: color-mix(in srgb, white 22%, transparent);
  transition: width 0.6s var(--ease-out-expo);
}
.poll-slide__label {
  position: relative;
  flex: 1;
  min-width: 0;
  color: white;
}
.poll-slide__thumb {
  position: relative;
  width: clamp(2.5rem, 6vh, 4rem);
  height: clamp(2.5rem, 6vh, 4rem);
  flex: none;
  border-radius: 0.5rem;
  object-fit: cover;
}
.poll-slide__summary {
  display: block;
  margin-top: 0.125rem;
  /* allow-type-px: relative to the option's projector-scaled size */
  font-size: 0.7em;
  color: color-mix(in srgb, white 75%, transparent);
}
.poll-slide__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem 0.75rem;
  margin-top: 0.25rem;
  color: color-mix(in srgb, white 75%, transparent);
}
.poll-slide__tag {
  border: 1px solid color-mix(in srgb, white 35%, transparent);
  border-radius: 999px;
  padding: 0 0.5rem;
}
.poll-slide__figure {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  gap: 0.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.poll-slide__count {
  /* allow-type-px: relative to the option's projector-scaled size */
  font-size: 0.75em;
  font-weight: 500;
  color: color-mix(in srgb, white 70%, transparent);
}
.poll-slide__foot {
  margin-top: 1.25rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, white 80%, transparent);
}
.poll-slide__reveal {
  color: white;
  background: transparent;
  border-color: color-mix(in srgb, white 45%, transparent);
  min-height: 2.75rem;
}
.poll-slide__reveal:hover {
  color: white;
  background: color-mix(in srgb, white 14%, transparent);
}
.poll-slide__reveal:focus-visible,
.poll-slide__link:focus-visible {
  outline: 2px solid white;
  outline-offset: 2px;
}
.poll-slide__kbd {
  margin-left: 0.5rem;
  border: 1px solid color-mix(in srgb, white 40%, transparent);
  border-radius: 0.25rem;
  padding: 0 0.3rem;
}
.poll-slide__link {
  color: white;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.poll-slide__muted {
  color: color-mix(in srgb, white 70%, transparent);
}
.poll-slide__note {
  margin-top: 0.5rem;
}
@media (prefers-reduced-motion: reduce) {
  .poll-slide__bar {
    transition: none;
  }
}
</style>
