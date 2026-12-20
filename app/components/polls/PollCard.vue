<script setup lang="ts">
/**
 * One decision as a glance, for the building feed and the home's vote sheet
 * (docs/spec-decisions.md, "Pages"). The decision's own page
 * (`/polls/:id`) carries the case, the rich options and the comments; this
 * card links there. A poll can still be voted on here, one tap; a ballot is
 * binding, so it is voted on its page, behind a confirm that names the unit
 * and what the vote changes from.
 *
 * Reads and votes go through /api/org/polls: the poll arrives with the
 * caller's own state (`you`) and results as visibility allows (`results`), and
 * every vote answers with the decision as it now stands, so the card never
 * reads Directus and never counts anything itself.
 */
import type { Poll } from "#core/app/composables/usePolls";
import { VOTE_REFUSAL_TEXT } from "#core/shared/decisions/access";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    poll: Poll;
    canManage?: boolean;
    /** On the Polls page every card is a poll, under an Open or Closed heading: no kicker. */
    hideKind?: boolean;
  }>(),
  { canManage: false, hideKind: false }
);

const emit = defineEmits<{ (e: "changed"): void }>();

const { vote, withdraw, closePoll, reopenPoll } = usePolls();
const { buildOrgPath } = useOrgNavigation();
const pageHref = computed(() => buildOrgPath(`/polls/${current.value.id}`));

/** The decision as last answered: the prop, then each vote's answer. */
const current = ref<Poll>(props.poll);
watch(
  () => props.poll,
  (p) => {
    current.value = p;
  }
);

const saving = useSaving();
const error = ref<string | null>(null);

const isClosed = computed(() => current.value.status === "closed");
const isBallot = computed(() => current.value.kind === "ballot");
const you = computed(() => current.value.you);
const results = computed(() => current.value.results);
const showResults = computed(() => results.value?.visible === true);

/** A ballot: the unit this owner is voting for (their first, unless they pick another). */
const unitId = ref<string | null>(null);
watch(
  () => you.value?.units,
  (units) => {
    if (!units?.some((u) => u.unitId === unitId.value)) unitId.value = units?.[0]?.unitId ?? null;
  },
  { immediate: true }
);
const unit = computed(() => you.value?.units.find((u) => u.unitId === unitId.value) ?? null);

const myOptionIds = computed<string[]>(() => {
  if (isBallot.value) return unit.value?.vote ? [unit.value.vote.optionId] : [];
  return you.value?.mine?.optionIds ?? [];
});
const hasVoted = computed(() => myOptionIds.value.length > 0);
/** A ballot is voted on its page, behind the confirm; the card only glances at it. */
const canVote = computed(() => you.value?.canVote === true && !isBallot.value);
const ballotToVote = computed(() => isBallot.value && you.value?.canVote === true && !isClosed.value);

const pct = (key: string) => {
  const r = results.value;
  const row = r?.options?.find((o) => o.key === key);
  const total = r?.turnout.weightVoted ?? 0;
  return row && total ? Math.round((row.weight / total) * 100) : 0;
};
const isMine = (key: string) => myOptionIds.value.includes(key);

const onVote = async (key: string) => {
  if (isClosed.value || !canVote.value) return;
  await saving.run("vote", async () => {
    error.value = null;
    try {
      const poll = current.value;
      let answer;
      if (isBallot.value) {
        if (isMine(key)) return;
        answer = await vote(poll, [key], unitId.value);
      } else if (poll.allow_multiple) {
        const next = isMine(key) ? myOptionIds.value.filter((k) => k !== key) : [...myOptionIds.value, key];
        answer = next.length ? await vote(poll, next) : await withdraw(poll);
      } else {
        // Tapping your own choice again takes the vote back.
        answer = isMine(key) ? await withdraw(poll) : await vote(poll, [key]);
      }
      if (answer?.decision) current.value = answer.decision;
    } catch (e: any) {
      console.error("Vote failed:", e);
      error.value = failureReason(e, "Your vote could not be saved. Try again.");
    }
  });
};

const onCloseOrReopen = () =>
  saving.run("close", async () => {
    error.value = null;
    try {
      await (isClosed.value ? reopenPoll : closePoll)(current.value.id);
      emit("changed");
    } catch (e: any) {
      error.value = failureReason(e, "That could not be saved. Try again.");
    }
  });

/** The footer's note when the caller is not voting now. */
const notVotingNote = computed(() => {
  if (isClosed.value || canVote.value || ballotToVote.value) return null;
  const reason = you.value?.refusal;
  if (reason === "past_deadline") return VOTE_REFUSAL_TEXT.past_deadline;
  return showResults.value ? "Results only" : "Results when voting closes";
});
</script>

<template>
  <div class="ios-card p-5">
    <div class="flex items-start gap-3">
      <div class="w-10 h-10 rounded-xl t-bg-accent/15 t-text-accent flex items-center justify-center flex-shrink-0">
        <Icon :name="isBallot ? 'lucide:vote' : 'lucide:bar-chart-3'" class="w-5 h-5" />
      </div>
      <div class="flex-1 min-w-0">
        <p v-if="current.status === 'draft' && current.shared_at" class="text-xs font-medium t-text-accent">Coming to a vote</p>
        <div v-if="!hideKind || isBallot" class="flex items-center gap-2">
          <span class="text-xs font-medium uppercase tracking-wide t-text-muted">{{ isBallot ? "Ballot" : "Poll" }}</span>
          <span v-if="isClosed && !hideKind" class="text-[10px] font-medium t-text-muted uppercase">Closed</span>
        </div>
        <h3 class="font-semibold t-text" :class="{ 'mt-0.5': !hideKind || isBallot }">
          <NuxtLink :to="pageHref" class="hover:underline">{{ current.title }}</NuxtLink>
        </h3>
        <p v-if="current.description" class="text-sm t-text-secondary mt-1">{{ current.description }}</p>
      </div>
      <ActionButton
        v-if="canManage && (!isClosed || !isBallot)"
        link
        class="text-xs flex-shrink-0 max-sm:-mt-3 max-sm:min-h-[44px]"
        :saving="saving.is('close')"
        :disabled="saving.active.value"
        @click="onCloseOrReopen"
      >
        {{ isClosed ? "Reopen poll" : isBallot ? "Close ballot" : "Close poll" }}
      </ActionButton>
    </div>

    <!-- A ballot: the unit's vote and who set it; voting is on the decision's page. -->
    <div v-if="isBallot && you.units.length" class="mt-3 space-y-1">
      <p v-for="u in you.units" :key="u.unitId" class="text-xs t-text-muted">
        <template v-if="u.vote">
          Unit {{ u.unitNumber || "—" }} voted for {{ current.options.find((o) => o.key === u.vote!.optionId)?.label ?? u.vote.optionId }}{{ u.vote.castBy ? `, set by ${u.vote.castBy}` : "" }}.
        </template>
        <template v-else>Unit {{ u.unitNumber || "—" }} has not voted.</template>
      </p>
    </div>

    <!-- Options -->
    <div class="mt-4 space-y-2">
      <!-- allow-shape: a poll option row with its result fill -->
      <!-- allow-raw-button: a poll option row with its result fill -->
      <button
        v-for="opt in current.options"
        :key="opt.key"
        type="button"
        :disabled="isClosed || saving.active.value || !canVote"
        class="relative w-full text-left rounded-xl border overflow-hidden transition-colors"
        :class="[
          isMine(opt.key) ? 't-border-accent' : 't-border',
          isClosed || !canVote ? 'cursor-default' : 'hover:t-border-accent',
        ]"
        @click="onVote(opt.key)"
      >
        <!-- Result fill -->
        <div
          v-if="showResults"
          class="absolute inset-y-0 left-0 t-bg-accent/10 transition-all"
          :style="{ width: pct(opt.key) + '%' }"
        />
        <div class="relative flex items-center justify-between px-3 py-2.5">
          <span class="text-sm font-medium t-text flex items-center gap-2">
            <Icon
              v-if="!isClosed && canVote"
              :name="isMine(opt.key) ? 'lucide:check-circle-2' : 'lucide:circle'"
              class="w-4 h-4"
              :class="isMine(opt.key) ? 't-text-accent' : 't-text-muted'"
            />
            {{ opt.label }}
          </span>
          <span v-if="showResults" class="text-xs font-semibold t-text-muted tabular-nums">
            {{ pct(opt.key) }}%
          </span>
        </div>
      </button>
    </div>

    <p v-if="isClosed && results?.outcome" class="mt-3 text-sm t-text-secondary">{{ results.outcome.sentence }}</p>
    <p v-if="error" class="mt-2 text-xs text-destructive" role="alert">{{ error }}</p>

    <!-- Footer -->
    <div class="mt-3 flex items-center justify-between gap-2 text-xs t-text-muted">
      <span>{{ results?.turnout.sentence }}</span>
      <!-- A manager reading on a grant is not a resident; say so rather than
           showing them a ballot that would refuse them. -->
      <span v-if="notVotingNote" class="italic">{{ notVotingNote }}</span>
      <span v-if="current.allow_multiple">Multiple choice</span>
      <span v-else-if="!isClosed && hasVoted && canVote">Tap again to change your vote</span>
    </div>
    <div class="mt-3 flex justify-end">
      <AppButton as-child size="sm" :variant="ballotToVote ? 'default' : 'outline'">
        <NuxtLink :to="pageHref" data-testid="poll-card-open">
          {{ ballotToVote ? (hasVoted ? "Review your unit's vote" : "Vote on this ballot") : "See the details" }}
          <Icon name="lucide:chevron-right" class="size-4 ml-1" />
        </NuxtLink>
      </AppButton>
    </div>
  </div>
</template>
