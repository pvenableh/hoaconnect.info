<!--
  DecisionsBoardVote — an open board vote on a motion (docs/spec-decision-track.md,
  slice 2). Board votes are named: every seat is listed with whether it has
  voted, and once closed, by name with its vote.

  A director votes Yes, No or Abstain and may change it until the vote closes.
  Whoever may close it (the board for a vote in the app; the board or whoever
  runs meetings for a vote at a meeting) closes it here. At a meeting they may
  also enter a vote taken by hand (moved by, seconded by, each seat's vote) and
  table the motion with a note. Everything shown is what the route answered.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { ApprovalVoteState, BoardVoteChoice } from "#core/app/composables/useBoardApprovals";
import { approvalRefusal } from "#core/app/composables/useBoardApprovals";
import { MAX_APPROVAL_NOTE_LENGTH } from "#core/shared/track/records";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ state: ApprovalVoteState; meetingHref?: string | null }>();
const emit = defineEmits<{ updated: [state: ApprovalVoteState]; reload: [] }>();

const api = useBoardApprovals();
const { confirm } = useConfirm();
const saving = useSaving();

const approval = computed(() => props.state.approval);
const atMeeting = computed(() => approval.value.method === "meeting_vote");
const mayClose = computed(() => (atMeeting.value ? !!props.state.can.runMeeting : !!props.state.can.decide));
const voteOf = computed(() => new Map(props.state.votes.map((v) => [v.memberId, v.vote])));

const VOTE_WORDS: Record<BoardVoteChoice, string> = { yes: "Yes", no: "No", abstain: "Abstain" };
const CHOICES = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "abstain", label: "Abstain" },
];

/** "vice_president" → "Vice president". */
const officeWords = (o: string) => {
  const w = o.replace(/_/g, " ").trim();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

const rule = computed(() =>
  atMeeting.value
    ? "Passes with more yes than no among the seats voting, when at least half the seats vote. A tie fails."
    : "A vote outside a meeting passes only if every seat votes yes."
);

// ---- A director's own vote ----
const pendingVote = ref<string | null>(null);
async function cast(choice: unknown) {
  const c = String(choice) as BoardVoteChoice;
  if (!props.state.can.vote || c === props.state.myVote || saving.active.value) return;
  pendingVote.value = c;
  await saving.run("vote", async () => {
    try {
      emit("updated", await api.vote(approval.value.id, c));
      toast.success(`Your vote: ${VOTE_WORDS[c]}`);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't save your vote. Try again."));
      if (approvalRefusal(e) === "closed") emit("reload");
    }
  });
}

// ---- Closing: moved, seconded, a hand vote, tabling ----
const NOBODY = "__nobody";
const movedBy = ref<string>(approval.value.movedBy?.id ?? NOBODY);
const secondedBy = ref<string>(approval.value.secondedBy?.id ?? NOBODY);
const handOpen = ref(false);
/** Each seat's vote in the hand-vote form: a choice, or "none" for not voting. */
const hand = ref<Record<string, BoardVoteChoice | "none">>({});
function openHand() {
  hand.value = Object.fromEntries(props.state.seats.map((s) => [s.memberId, voteOf.value.get(s.memberId) ?? "none"]));
  handOpen.value = true;
}
const HAND_CHOICES = [...CHOICES, { value: "none", label: "Not voting" }];
const person = (id: string) => (id === NOBODY ? null : id);

async function saveHand() {
  if (saving.active.value) return;
  await saving.run("hand", async () => {
    try {
      const votes = Object.entries(hand.value).map(([memberId, v]) => ({ memberId, vote: v === "none" ? null : v }));
      emit("updated", await api.handVote(approval.value.id, { movedBy: person(movedBy.value), secondedBy: person(secondedBy.value), votes }));
      handOpen.value = false;
      toast.success("Hand vote entered");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't enter the hand vote. Try again."));
    }
  });
}

const tabling = ref(false);
const note = ref("");
const closeError = ref<string | null>(null);
const quorumBlocked = ref(false);

async function closeVote(tabled: boolean) {
  if (saving.active.value) return;
  closeError.value = null;
  quorumBlocked.value = false;
  if (tabled && !note.value.trim()) {
    closeError.value = "Say why it is tabled, so the minutes explain it.";
    return;
  }
  if (!tabled) {
    const standing = props.state.standing;
    const ok = await confirm({
      title: "Close the vote?",
      body: `${standing ? `${standing.sentence} ` : ""}Closing is final: the result and each director's vote go into the Community Ledger${atMeeting.value ? " and the meeting's minutes" : ""}.`,
      confirmLabel: "Close the vote",
    });
    if (!ok) return;
  }
  await saving.run(tabled ? "table" : "close", async () => {
    try {
      const done = await api.close(approval.value.id, {
        tabled,
        note: note.value.trim() || null,
        ...(atMeeting.value ? { movedBy: person(movedBy.value), secondedBy: person(secondedBy.value) } : {}),
      });
      note.value = "";
      tabling.value = false;
      const s = done.approval.status;
      toast.success(s === "passed" ? "Approved by the board" : s === "failed" ? "Not approved" : "Tabled");
      if (!done.recorded) toast.warning("Saved, but the Community Ledger did not record it.");
      if (done.minutesError) toast.warning(done.minutesError);
      if (done.ideaError) toast.warning(done.ideaError);
      emit("reload");
    } catch (e: any) {
      const reason = approvalRefusal(e);
      if (reason === "quorum") quorumBlocked.value = true;
      closeError.value = failureReason(e, "Couldn't close the vote. Try again.");
      if (reason === "already_decided" || reason === "changed") emit("reload");
    }
  });
}
</script>

<template>
  <div class="space-y-4" data-testid="board-vote">
    <p class="type-meta" data-testid="board-vote-rule">{{ rule }}</p>

    <!-- The seats, named, with whether each has voted -->
    <div>
      <p class="type-label t-text-muted mb-1">The board</p>
      <ul class="space-y-1 text-sm" data-testid="board-vote-seats">
        <li v-for="s in state.seats" :key="s.memberId" class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span class="t-text">{{ s.name }}<span v-if="s.office" class="type-meta"> · {{ officeWords(s.office) }}</span></span>
          <span class="type-meta">{{ s.voted ? "Voted" : "Not yet" }}</span>
        </li>
      </ul>
      <p v-if="!state.seats.length" class="type-meta">No board seats are on file. Add the board under Board before voting.</p>
      <p v-if="state.standing" class="text-sm t-text-secondary mt-2" data-testid="board-vote-standing">If it closed now: {{ state.standing.sentence }}</p>
    </div>

    <!-- A director's own vote -->
    <div v-if="state.can.vote" class="border-t t-border pt-3 space-y-2" data-testid="board-vote-mine">
      <p class="text-sm font-medium t-text-secondary">Your vote</p>
      <!-- Buttons, not a segmented control: an arrow key there selects, and here a selection is a vote. -->
      <div role="group" aria-label="Your vote" class="flex flex-wrap gap-2">
        <AppButton
          v-for="c in CHOICES"
          :key="c.value"
          type="button"
          size="sm"
          :variant="state.myVote === c.value ? 'default' : 'outline'"
          :aria-pressed="state.myVote === c.value"
          :saving="saving.is('vote') && pendingVote === c.value"
          :data-testid="`board-vote-${c.value}`"
          @click="cast(c.value)"
        >
          <Icon v-if="state.myVote === c.value" name="lucide:check" class="size-4 mr-1" aria-hidden="true" />
          {{ c.label }}
        </AppButton>
      </div>
      <p class="type-meta">{{ state.myVote ? "You can change it until the vote closes." : "Your vote is recorded by name." }}</p>
    </div>
    <p v-else-if="!state.can.voting" class="type-meta">The vote opens when the meeting starts.</p>

    <!-- Closing -->
    <form v-if="mayClose && state.can.voting" :ref="saving.root" class="border-t t-border pt-3 space-y-3" data-testid="board-vote-close" @submit.prevent="closeVote(false)">
      <div v-if="atMeeting" class="grid gap-3 sm:grid-cols-2">
        <div>
          <span id="board-vote-moved-label" class="block text-sm font-medium t-text-secondary mb-1">Moved by</span>
          <Select v-model="movedBy">
            <AppSelectTrigger class="w-full" aria-labelledby="board-vote-moved-label" data-testid="board-vote-moved">
              <SelectValue placeholder="Choose a director" />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="NOBODY">Not recorded</SelectItem>
              <SelectItem v-for="s in state.seats" :key="s.memberId" :value="s.memberId">{{ s.name }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <div>
          <span id="board-vote-seconded-label" class="block text-sm font-medium t-text-secondary mb-1">Seconded by</span>
          <Select v-model="secondedBy">
            <AppSelectTrigger class="w-full" aria-labelledby="board-vote-seconded-label" data-testid="board-vote-seconded">
              <SelectValue placeholder="Choose a director" />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="NOBODY">Not recorded</SelectItem>
              <SelectItem v-for="s in state.seats" :key="s.memberId" :value="s.memberId">{{ s.name }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </div>

      <!-- A vote taken by hand in the room -->
      <div v-if="atMeeting && handOpen" class="space-y-2" data-testid="board-vote-hand">
        <p class="type-meta">Enter how each director voted in the room. It replaces any vote cast in the app.</p>
        <div v-for="s in state.seats" :key="s.memberId" class="space-y-1">
          <p class="text-sm t-text">{{ s.name }}</p>
          <AppSegmentedControl v-model="hand[s.memberId]" :items="HAND_CHOICES" size="sm" fill :label="`${s.name}'s vote`" />
        </div>
        <div class="flex flex-wrap gap-2">
          <AppButton type="button" size="sm" :saving="saving.is('hand')" data-testid="board-vote-hand-save" @click="saveHand">Save the hand vote</AppButton>
          <AppButton type="button" variant="ghost" size="sm" @click="handOpen = false">Cancel</AppButton>
        </div>
      </div>

      <div v-if="tabling">
        <label for="board-vote-note" class="block text-sm font-medium t-text-secondary mb-1">Why it is tabled (needed, so the minutes explain it)</label>
        <AppTextarea id="board-vote-note" v-model="note" rows="2" :maxlength="MAX_APPROVAL_NOTE_LENGTH" required aria-required="true" data-testid="board-vote-note" />
      </div>

      <p v-if="closeError" class="text-sm text-destructive" role="alert" data-testid="board-vote-error">
        {{ closeError }}
        <template v-if="quorumBlocked && meetingHref">
          <NuxtLink :to="meetingHref" class="t-accent-app underline">Record the quorum on the meeting's minutes</NuxtLink>.
        </template>
      </p>

      <div class="flex flex-wrap gap-2">
        <template v-if="!tabling">
          <AppButton type="submit" size="sm" :saving="saving.is('close')" data-testid="board-vote-close-button">Close the vote</AppButton>
          <AppButton v-if="atMeeting && !handOpen" type="button" variant="outline" size="sm" data-testid="board-vote-hand-open" @click="openHand">Enter a hand vote</AppButton>
          <AppButton v-if="atMeeting" type="button" variant="ghost" size="sm" data-testid="board-vote-table-open" @click="tabling = true">Table it</AppButton>
        </template>
        <template v-else>
          <AppButton type="button" size="sm" :saving="saving.is('table')" data-testid="board-vote-table" @click="closeVote(true)">Table it</AppButton>
          <AppButton type="button" variant="ghost" size="sm" @click="tabling = false">Cancel</AppButton>
        </template>
      </div>
    </form>
  </div>
</template>
