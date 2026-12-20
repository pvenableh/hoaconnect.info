<script setup lang="ts">
/**
 * A board motion on the meeting room's screen (docs/spec-decision-track.md, slice 2, "In the meeting"), shown
 * when whoever runs the room presents the motion's agenda slide. On the pattern of the live poll slide
 * (PresentationsPollSlide): the motion, the option's image and cost, and "3 of 5 directors have voted".
 *
 * While the vote is open the room sees the count only, never who voted or how; a director gets Yes, No and
 * Abstain on their own device, and sees only their own vote. Once decided: the result and the roll call by
 * name. Everything shown is what GET /board-approvals/:id/screen answered (`motionScreenOf`).
 *
 * Reads when it comes on screen, then every 10 s while it is on screen, the tab is visible and the vote is
 * open: one request per tick, the next timed from the answer. The option's image is asked for once.
 */
import { toast } from "vue-sonner";
import type { BoardVoteChoice, MotionScreen } from "#core/app/composables/useBoardApprovals";
import { approvalRefusal } from "#core/app/composables/useBoardApprovals";
import { LIVE_SLIDE_REFRESH_MS } from "#core/shared/presentations/live-poll";
import { shouldRefreshMotion } from "#core/shared/track/motion-screen";
import { failureReason } from "#core/shared/failure-reason";

/** `active`: the motion is on screen (true unless said otherwise); off screen it stops reading. */
const props = withDefaults(defineProps<{ approvalId: string; active?: boolean }>(), { active: true });

const api = useBoardApprovals();
const saving = useSaving();

const screen = ref<MotionScreen | null>(null);
const failed = ref(false);
const loaded = ref(false);
const visible = ref(true);

let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let alive = true;
/** The approval the current read is for: a read for one shown earlier is dropped. */
let reading = "";

const isActive = () => props.active;

function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
}

async function load() {
  if (inFlight) return;
  inFlight = true;
  stop();
  const id = props.approvalId;
  reading = id;
  const had = screen.value?.id === id ? screen.value : null;
  try {
    const next = await api.screen(id, !had);
    if (reading !== id) return;
    // A read without the image keeps the one already shown.
    screen.value = had?.option && next.option ? { ...next, option: { ...next.option, image: next.option.image ?? had.option.image } } : next;
    failed.value = false;
  } catch {
    if (reading === id) failed.value = true;
  } finally {
    inFlight = false;
    if (reading === id) {
      loaded.value = true;
      schedule();
    }
  }
}

function schedule() {
  stop();
  if (!alive) return;
  if (shouldRefreshMotion({ active: isActive(), visible: visible.value, screen: screen.value, failed: failed.value })) {
    timer = setTimeout(load, LIVE_SLIDE_REFRESH_MS);
  }
}

function onVisibility() {
  visible.value = document.visibilityState !== "hidden";
  if (visible.value && isActive()) void load();
  else stop();
}

watch(
  () => [props.approvalId, isActive()] as const,
  ([id, active], before) => {
    if (before && id !== before[0]) {
      screen.value = null;
      loaded.value = false;
      inFlight = false;
    }
    if (active) void load();
    else stop();
  }
);

onMounted(() => {
  visible.value = document.visibilityState !== "hidden";
  document.addEventListener("visibilitychange", onVisibility);
  if (isActive()) void load();
});
onBeforeUnmount(() => {
  alive = false;
  stop();
  document.removeEventListener("visibilitychange", onVisibility);
});

const VOTE_WORDS: Record<BoardVoteChoice, string> = { yes: "Yes", no: "No", abstain: "Abstain" };
const CHOICES: BoardVoteChoice[] = ["yes", "no", "abstain"];
const pending = ref<BoardVoteChoice | null>(null);

async function cast(choice: BoardVoteChoice) {
  const s = screen.value;
  if (!s?.viewer.canVote || s.viewer.myVote === choice || saving.active.value) return;
  pending.value = choice;
  await saving.run("vote", async () => {
    try {
      await api.vote(s.id, choice);
      toast.success(`Your vote: ${VOTE_WORDS[choice]}`);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't save your vote. Try again."));
      if (approvalRefusal(e) !== "closed") return;
    }
    await load();
  });
}

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 });
const statusLabel = computed(() => {
  const s = screen.value;
  if (!s) return "";
  if (s.status === "passed") return "Passed";
  if (s.status === "failed") return "Not passed";
  if (s.open) return "Voting open";
  if (s.status === "tabled") return "Tabled";
  return "Not open yet";
});
const statusTone = computed(() => {
  const s = screen.value;
  return s?.status === "passed" ? "good" : s?.status === "failed" ? "bad" : s?.open ? "info" : s?.status === "tabled" ? "warn" : "neutral";
});
const ROLL: Array<{ key: "yes" | "no" | "abstain" | "notVoting"; label: string }> = [
  { key: "yes", label: "Yes" },
  { key: "no", label: "No" },
  { key: "abstain", label: "Abstained" },
  { key: "notVoting", label: "Not voting" },
];
</script>

<template>
  <section class="ios-card p-4 sm:p-5 space-y-4" aria-label="Motion on screen" data-testid="room-motion" :data-motion-status="screen?.status ?? 'none'">
    <div v-if="!loaded" class="flex justify-center py-6">
      <span class="spinner-ios" role="status" aria-label="Loading the motion" />
    </div>

    <p v-else-if="!screen" class="text-sm t-text-muted" role="status">Couldn't load this motion. Trying again…</p>

    <template v-else>
      <div class="flex flex-wrap items-center gap-2">
        <span class="t-overline">Motion</span>
        <AppStatusDot :tone="statusTone" :label="statusLabel" data-testid="room-motion-status" />
      </div>
      <h2 class="text-xl sm:text-2xl font-semibold t-text leading-snug" data-testid="room-motion-text">{{ screen.motion }}</h2>

      <div v-if="screen.option" class="flex items-center gap-3" data-testid="room-motion-option">
        <img
          v-if="screen.option.image"
          :src="`${screen.option.image}?width=160&height=160&fit=cover`"
          alt=""
          class="size-16 sm:size-20 rounded-xl object-cover shrink-0"
          loading="lazy"
          data-testid="room-motion-image"
        />
        <div class="min-w-0">
          <p class="text-base font-medium t-text">{{ screen.option.label }}</p>
          <p v-if="screen.option.cost != null" class="text-sm t-text-secondary tabular-nums" data-testid="room-motion-cost">
            {{ money(screen.option.cost) }}
          </p>
        </div>
      </div>

      <!-- Decided: the result and the roll call by name -->
      <div v-if="screen.roll" class="border-t t-border pt-3 space-y-2" data-testid="room-motion-roll">
        <p class="text-base font-medium t-text" data-testid="room-motion-result">{{ screen.roll.result }}</p>
        <dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <template v-for="r in ROLL" :key="r.key">
            <template v-if="screen.roll[r.key].length">
              <dt class="t-text-muted">{{ r.label }}</dt>
              <dd class="t-text" :data-testid="`room-motion-roll-${r.key}`">{{ screen.roll[r.key].join(", ") }}</dd>
            </template>
          </template>
        </dl>
      </div>

      <!-- A sign-off has no roll call: who signed it -->
      <p v-else-if="screen.signedOff" class="text-base font-medium t-text border-t t-border pt-3" data-testid="room-motion-signed-off">
        {{ screen.signedOff }}
      </p>

      <!-- Open, or not decided: the count only -->
      <p v-else class="text-base t-text-secondary tabular-nums" aria-live="polite" data-testid="room-motion-turnout">
        {{ screen.turnout }}
      </p>
      <p v-if="screen.status === 'tabled' && screen.note && !screen.open" class="text-sm t-text-secondary">{{ screen.note }}</p>

      <!-- A director's own vote, on their own device -->
      <div v-if="screen.viewer.canVote" class="border-t t-border pt-3 space-y-2" data-testid="room-motion-mine">
        <p class="text-sm font-medium t-text-secondary">Your vote</p>
        <!-- Buttons, not a segmented control: an arrow key there selects, and here a selection is a vote. -->
        <div role="group" aria-label="Your vote" class="flex flex-wrap gap-2">
          <AppButton
            v-for="c in CHOICES"
            :key="c"
            type="button"
            :variant="screen.viewer.myVote === c ? 'default' : 'outline'"
            :aria-pressed="screen.viewer.myVote === c"
            :saving="saving.is('vote') && pending === c"
            :data-testid="`room-motion-${c}`"
            @click="cast(c)"
          >
            <Icon v-if="screen.viewer.myVote === c" name="lucide:check" class="size-4 mr-1" aria-hidden="true" />
            {{ VOTE_WORDS[c] }}
          </AppButton>
        </div>
        <p class="type-meta">
          {{
            screen.viewer.myVote
              ? "You can change it until the vote closes. The room sees the count, not your vote."
              : "Your vote is recorded by name. The room sees the count until the vote closes."
          }}
        </p>
      </div>
      <p v-else-if="!screen.open && screen.status === 'pending'" class="type-meta">The vote opens when the meeting starts.</p>

      <p v-if="failed" class="type-meta" role="status">Couldn't refresh. Showing the last count.</p>
    </template>
  </section>
</template>
