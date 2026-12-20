<!--
  DecisionsBoardApproval — a closed decision taken to the board
  (docs/spec-decision-track.md, slice 1: the hand-off).

  Not sent yet: with a chosen option, the motion (editable) and "Send to the
  board" (the outcome is the Result card's, just above); otherwise a quiet "Send to the board anyway" where the
  board names the option and words the motion. Waiting or tabled: the motion and
  Approve, Not approved or Table, with a note that the last two need. Approved:
  who and when, the note, then the project it started or "Start the project",
  or who can start it. Not approved: the note.

  Everything is what `GET /api/org/board-approvals` gave this caller. A caller
  the route refuses sees nothing: the panel is for the board and whoever runs
  decisions or projects.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type {
  ApprovalOptionChoice,
  ApprovalVoteState,
  BoardApprovalMethod,
  BoardApprovalStatus,
  DecisionApprovalRead,
  MeetingChoice,
} from "#core/app/composables/useBoardApprovals";
import { approvalLine, approvalRefusal } from "#core/app/composables/useBoardApprovals";
import { MAX_APPROVAL_NOTE_LENGTH, MAX_MOTION_LENGTH } from "#core/shared/track/records";
import { CHOSEN_BY, formatCost } from "#core/shared/track/handoff";
import { failureReason } from "#core/shared/failure-reason";

/** `trackSays`: the page's track already says the board's answer on its Board stop, so it is not said twice. */
const props = defineProps<{ pollId: string; trackSays?: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const api = useBoardApprovals();
const { confirm } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const saving = useSaving();

const read = ref<DecisionApprovalRead | null>(null);
async function load() {
  try {
    read.value = await api.forDecision(props.pollId);
  } catch {
    // Refused (not the board, nor running decisions or projects) or unreadable: no panel.
    read.value = null;
  }
}
watch(() => props.pollId, load, { immediate: true });

const approval = computed(() => read.value?.approval ?? null);
const decision = computed(() => read.value?.decision ?? null);
const can = computed(() => read.value?.can ?? { decide: false, startProject: false, projectWrite: false });
const shown = computed(() => !!read.value && decision.value?.closed === true);
const chosen = computed(() => decision.value?.options.find((o) => o.key === decision.value?.chosenKey) ?? null);

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "");
const costWords = (cost: number | null) => (cost === null ? "" : ` · ${formatCost(cost)}`);

const STATUS: Record<BoardApprovalStatus, { tone: "info" | "warn" | "good" | "bad"; label: string }> = {
  pending: { tone: "info", label: "Waiting for the board" },
  tabled: { tone: "warn", label: "Tabled" },
  passed: { tone: "good", label: "Approved" },
  failed: { tone: "bad", label: "Not approved" },
};

// ---- Not sent yet ----
const motion = ref("");
/** "Send to the board anyway" opened, for an outcome with no chosen option. */
const anyway = ref(false);
const optionKey = ref("");
const sendError = ref<string | null>(null);
watch(
  chosen,
  (o) => {
    if (o) motion.value = o.motion;
  },
  { immediate: true }
);
/** A hand-picked option was not chosen by the voters: its motion drops "as chosen by…". */
const ownWords = (o: ApprovalOptionChoice) => o.motion.replace(CHOSEN_BY, "");
function onPick(key: unknown) {
  optionKey.value = String(key ?? "");
  const o = decision.value?.options.find((x) => x.key === optionKey.value);
  if (o) motion.value = ownWords(o);
}
const canSend = computed(() => {
  const m = motion.value.trim();
  if (!m || m.length > MAX_MOTION_LENGTH) return false;
  return chosen.value ? true : !!optionKey.value;
});

async function send() {
  if (!canSend.value || saving.active.value) return;
  sendError.value = null;
  await saving.run("send", async () => {
    try {
      const body = chosen.value ? { motion: motion.value.trim() } : { optionId: optionKey.value, motion: motion.value.trim() };
      const answer = await api.send(props.pollId, body);
      if (read.value) read.value = { ...read.value, approval: answer.approval };
      toast.success(answer.created ? "Sent to the board" : "Already with the board");
      emit("changed");
    } catch (e: any) {
      const reason = approvalRefusal(e);
      const msg = failureReason(e, "Couldn't send it to the board. Try again.");
      if (reason === "option_required" || reason === "motion_required" || reason === "motion_too_long") sendError.value = msg;
      else toast.error(msg);
      if (reason === "not_closed") await load();
    }
  });
}

// ---- Waiting or tabled: the board answers ----
type Answer = "passed" | "failed" | "tabled";
const ANSWERS = [
  { value: "passed", label: "Approve" },
  { value: "failed", label: "Not approved" },
  { value: "tabled", label: "Table" },
];
const answer = ref<Answer>("passed");
const note = ref("");
const decideError = ref<string | null>(null);
const noteNeeded = computed(() => answer.value !== "passed");
const canDecide = computed(() => {
  const n = note.value.trim();
  if (n.length > MAX_APPROVAL_NOTE_LENGTH) return false;
  return !noteNeeded.value || !!n;
});
const DECIDE_LABEL: Record<Answer, string> = { passed: "Approve", failed: "Record as not approved", tabled: "Table it" };

async function decide() {
  const a = approval.value;
  if (!a || !canDecide.value || saving.active.value) return;
  decideError.value = null;
  if (answer.value !== "tabled") {
    const ok = await confirm({
      title: answer.value === "passed" ? "Approve this motion?" : "Record it as not approved?",
      body: "This is final, and it is recorded in the Community Ledger.",
      confirmLabel: DECIDE_LABEL[answer.value],
      destructive: answer.value === "failed",
    });
    if (!ok) return;
  }
  await saving.run("decide", async () => {
    try {
      const done = await api.decide(a.id, answer.value, note.value.trim() || null);
      if (read.value) read.value = { ...read.value, approval: done.approval };
      note.value = "";
      toast.success(done.approval.status === "passed" ? "Approved" : done.approval.status === "failed" ? "Recorded as not approved" : "Tabled");
      if (!done.recorded) toast.warning("Saved, but the Community Ledger did not record it.");
      if (done.ideaError) toast.warning(done.ideaError);
      emit("changed");
      // Approved: the route now says whether this caller may start the project.
      if (done.approval.status === "passed") await load();
    } catch (e: any) {
      const reason = approvalRefusal(e);
      const msg = failureReason(e, "Couldn't save the board's answer. Try again.");
      if (reason === "note_required" || reason === "note_too_long") decideError.value = msg;
      else toast.error(msg);
      if (reason === "already_decided") await load();
    }
  });
}

// ---- Approved: the project ----
const handoffOpen = ref(false);
const decidedLine = computed(() => (approval.value ? approvalLine(approval.value) : ""));

// ---- Slice 2: how the board approves, the meeting, the vote ----
const presentationsBase = usePresentationsBase();
const voteState = computed<ApprovalVoteState | null>(() =>
  approval.value && read.value
    ? {
        approval: approval.value,
        seats: read.value.seats ?? [],
        votes: read.value.votes ?? [],
        myVote: read.value.myVote ?? null,
        standing: read.value.standing ?? null,
        minutes: read.value.minutes ?? null,
        can: { decide: can.value.decide, vote: !!can.value.vote, voting: !!can.value.voting, runMeeting: !!can.value.runMeeting },
      }
    : null
);
function applyState(state: ApprovalVoteState) {
  if (!read.value) return;
  read.value = {
    ...read.value,
    approval: state.approval,
    seats: state.seats,
    votes: state.votes,
    myVote: state.myVote,
    standing: state.standing,
    minutes: state.minutes ?? read.value.minutes ?? null,
    can: { ...read.value.can, ...state.can },
  };
  emit("changed");
}

const isOpen = computed(() => approval.value?.status === "pending" || approval.value?.status === "tabled");
const isVote = computed(() => approval.value?.method === "board_vote" || approval.value?.method === "meeting_vote");
/** The method can change until somebody has voted. */
const methodLocked = computed(() => (read.value?.votes?.length ?? 0) > 0);
const METHODS = [
  { value: "sign_off", label: "Sign off now" },
  { value: "board_vote", label: "Board vote" },
  { value: "meeting_vote", label: "At a meeting" },
];
const METHOD_HINT: Record<BoardApprovalMethod, string> = {
  sign_off: "One board member or an administrator approves it for the board.",
  board_vote: "Every director votes in the app. Outside a meeting it passes only if every seat votes yes.",
  meeting_vote: "The board votes at a meeting. The motion goes on that meeting's agenda, and the result goes into its minutes.",
};
const methodChoice = ref<BoardApprovalMethod>("sign_off");
watch(
  () => approval.value?.method,
  (m) => {
    methodChoice.value = (m as BoardApprovalMethod) || "sign_off";
  },
  { immediate: true }
);

const meetingList = ref<MeetingChoice[] | null>(null);
const meetingPick = ref("");
const picking = ref(false);
async function loadMeetings() {
  if (meetingList.value) return;
  try {
    const m = await api.meetings();
    meetingList.value = [...(m.next ? [m.next] : []), ...m.others];
    if (m.next) meetingPick.value = m.next.id;
  } catch (e: any) {
    meetingList.value = [];
    toast.error(failureReason(e, "Couldn't load the meetings. Try again."));
  }
}
const meetingWords = (m: Pick<MeetingChoice, "title" | "date">) => (m.date ? `${m.title}, ${day(m.date)}` : m.title);
const meetingHref = (id: string) => buildOrgPath(`${presentationsBase.meetings()}/${id}/minutes`);

async function onMethod(value: unknown) {
  const a = approval.value;
  const m = String(value) as BoardApprovalMethod;
  methodChoice.value = m;
  if (!a || methodLocked.value) return;
  if (m === "meeting_vote") {
    if (a.method === "meeting_vote" && a.meeting) return;
    picking.value = true;
    await loadMeetings();
    return;
  }
  picking.value = false;
  if (a.method === m) return;
  await saving.run("method", async () => {
    try {
      applyState(await api.setMethod(a.id, m));
      toast.success(m === "board_vote" ? "The board votes in the app" : "Set to a sign-off");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't change how the board approves. Try again."));
      methodChoice.value = (a.method as BoardApprovalMethod) || "sign_off";
      if (approvalRefusal(e) === "has_votes") await load();
    }
  });
}

/**
 * Put the motion on the chosen meeting, then make it a meeting vote. Two calls:
 * once the first lands the page shows it, so a failed second one says the
 * motion is on the agenda but not yet voted there, and choosing At a meeting
 * again finishes it.
 */
async function putOnMeeting() {
  const a = approval.value;
  if (!a || !meetingPick.value || saving.active.value) return;
  await saving.run("meeting", async () => {
    let placed: Awaited<ReturnType<typeof api.setMeeting>>;
    try {
      placed = await api.setMeeting(a.id, meetingPick.value);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't put it on that meeting. Try again."));
      if (approvalRefusal(e) === "has_votes") await load();
      return;
    }
    if (placed.warning) toast.warning(placed.warning);
    applyState(placed);
    picking.value = false;
    if (placed.approval.method !== "meeting_vote") {
      try {
        applyState(await api.setMethod(a.id, "meeting_vote"));
      } catch (e: any) {
        methodChoice.value = (placed.approval.method as BoardApprovalMethod) || "sign_off";
        toast.error(`It's on the meeting's agenda, but not yet a vote at the meeting. ${failureReason(e, "Choose At a meeting again.")}`);
        if (approvalRefusal(e) === "has_votes") await load();
        return;
      }
    }
    toast.success("On the meeting's agenda");
  });
}

async function takeOffMeeting() {
  const a = approval.value;
  if (!a || saving.active.value) return;
  const ok = await confirm({
    title: "Take it off the meeting?",
    body: "The motion comes off that meeting's agenda, and the board signs it off instead unless you choose another meeting.",
    confirmLabel: "Take it off",
  });
  if (!ok) return;
  await saving.run("meeting", async () => {
    try {
      const done = await api.setMeeting(a.id, null);
      applyState(done);
      toast.success(done.methodReset ? "Taken off the meeting. The board signs it off instead." : "Taken off the meeting");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't take it off the meeting. Try again."));
    }
  });
}

// ---- Decided by a vote: the roll call, by name ----
const roll = computed(() => {
  const r = read.value;
  if (!r || !isVote.value) return null;
  const by = (v: string) => (r.votes ?? []).filter((x) => x.vote === v).map((x) => x.name);
  const voted = new Set((r.votes ?? []).map((v) => v.memberId));
  const notVoting = (r.seats ?? []).filter((s) => !voted.has(s.memberId)).map((s) => s.name);
  const part = (label: string, names: string[]) => (names.length ? `${label}: ${names.join(", ")}.` : "");
  return [part("Yes", by("yes")), part("No", by("no")), part("Abstained", by("abstain")), part("Not voting", notVoting)].filter(Boolean).join(" ");
});

// ---- Ratify a sign-off or board vote at a later meeting ----
const ratifying = ref(false);
const canRatify = computed(() => {
  const a = approval.value;
  return !!a && a.status === "passed" && a.method !== "meeting_vote" && !a.meeting && can.value.decide;
});
async function openRatify() {
  ratifying.value = true;
  await loadMeetings();
}
async function ratify() {
  const a = approval.value;
  if (!a || !meetingPick.value || saving.active.value) return;
  await saving.run("ratify", async () => {
    try {
      applyState(await api.ratify(a.id, meetingPick.value));
      ratifying.value = false;
      toast.success("On the meeting's agenda to ratify");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't bring it to that meeting. Try again."));
    }
  });
}
</script>

<template>
  <section v-if="shown" class="ios-card p-4 sm:p-5 space-y-4" aria-labelledby="board-approval" data-testid="board-approval">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="board-approval" class="type-card t-text">Board approval</h2>
      <AppStatusDot v-if="approval" :tone="STATUS[approval.status].tone" :label="STATUS[approval.status].label" data-testid="board-approval-status" />
    </div>

    <!-- Not sent yet, with an option the voters chose -->
    <!-- The outcome sentence is the Result card's, just above: not repeated here. -->
    <template v-if="!approval && chosen">
      <form v-if="can.decide" :ref="saving.root" class="space-y-3" data-testid="board-approval-send" @submit.prevent="send">
        <div>
          <label for="board-approval-motion" class="block text-sm font-medium t-text-secondary mb-1">The motion the board votes on</label>
          <AppTextarea id="board-approval-motion" v-model="motion" rows="2" :maxlength="MAX_MOTION_LENGTH" data-testid="board-approval-motion" />
          <p class="type-meta mt-1">Change the words if the board needs them different.</p>
        </div>
        <p v-if="sendError" class="text-sm text-destructive" role="alert">{{ sendError }}</p>
        <AppButton type="submit" size="sm" :saving="saving.is('send')" :disabled="!canSend" data-testid="board-approval-send-button">
          <Icon name="lucide:gavel" class="size-4 mr-1.5" aria-hidden="true" />
          Send to the board
        </AppButton>
      </form>
      <p v-else class="type-meta">The board hasn't been asked to approve it yet.</p>
    </template>

    <!-- Not sent yet, nothing chosen: the board may still take it up -->
    <template v-else-if="!approval">
      <p v-if="!can.decide" class="type-meta">The board hasn't been asked to approve it yet.</p>
      <template v-else>
        <AppButton v-if="!anyway" variant="ghost" size="sm" data-testid="board-approval-anyway" @click="anyway = true">Send to the board anyway</AppButton>
        <form v-else :ref="saving.root" class="space-y-3" data-testid="board-approval-send" @submit.prevent="send">
          <p class="type-meta">The vote didn't settle it. Choose the option the board is asked to approve, and word the motion.</p>
          <div>
            <span id="board-approval-option-label" class="block text-sm font-medium t-text-secondary mb-1">Option</span>
            <Select :model-value="optionKey" @update:model-value="onPick">
              <AppSelectTrigger class="w-full" aria-labelledby="board-approval-option-label" data-testid="board-approval-option">
                <SelectValue placeholder="Choose an option" />
              </AppSelectTrigger>
              <AppSelectContent>
                <SelectItem v-for="o in decision?.options ?? []" :key="o.key" :value="o.key">{{ o.label }}{{ costWords(o.cost) }}</SelectItem>
              </AppSelectContent>
            </Select>
          </div>
          <div>
            <label for="board-approval-motion" class="block text-sm font-medium t-text-secondary mb-1">The motion the board votes on</label>
            <AppTextarea id="board-approval-motion" v-model="motion" rows="2" :maxlength="MAX_MOTION_LENGTH" data-testid="board-approval-motion" />
          </div>
          <p v-if="sendError" class="text-sm text-destructive" role="alert">{{ sendError }}</p>
          <div class="flex flex-wrap gap-2">
            <AppButton type="submit" size="sm" :saving="saving.is('send')" :disabled="!canSend" data-testid="board-approval-send-button">Send to the board</AppButton>
            <AppButton type="button" variant="ghost" size="sm" @click="anyway = false">Cancel</AppButton>
          </div>
        </form>
      </template>
    </template>

    <!-- Sent -->
    <template v-else>
      <div>
        <p class="type-label t-text-muted">Motion</p>
        <p class="t-text" data-testid="board-approval-motion-text">{{ approval.motion }}</p>
      </div>

      <!-- Waiting or tabled -->
      <template v-if="approval.status === 'pending' || approval.status === 'tabled'">
        <p v-if="approval.status === 'tabled'" class="text-sm t-text-secondary" data-testid="board-approval-note">
          {{ decidedLine }}<template v-if="approval.note"> {{ approval.note }}</template>
        </p>
        <!-- How the board approves: a sign-off, a vote in the app, or a vote at a meeting -->
        <div v-if="can.decide" class="space-y-2 border-t t-border pt-3" data-testid="board-approval-method">
          <p class="text-sm font-medium t-text-secondary">How the board approves it</p>
          <AppSegmentedControl
            v-if="!methodLocked"
            :model-value="methodChoice"
            :items="METHODS"
            size="sm"
            fill
            label="How the board approves it"
            @update:model-value="onMethod"
          />
          <p class="type-meta">{{ methodLocked ? "Directors have started voting, so this can't change now." : METHOD_HINT[methodChoice] }}</p>

          <!-- Choosing the meeting -->
          <div v-if="picking || (methodChoice === 'meeting_vote' && !approval.meeting)" class="space-y-2" data-testid="board-approval-meeting-pick">
            <p v-if="meetingList && !meetingList.length" class="type-meta">
              No board meeting is coming up. Schedule one on the Meetings page, then come back here.
            </p>
            <template v-else-if="meetingList">
              <span id="board-approval-meeting-label" class="block text-sm font-medium t-text-secondary">Which meeting</span>
              <Select v-model="meetingPick">
                <AppSelectTrigger class="w-full" aria-labelledby="board-approval-meeting-label" data-testid="board-approval-meeting-select">
                  <SelectValue placeholder="Choose a meeting" />
                </AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem v-for="m in meetingList" :key="m.id" :value="m.id">{{ meetingWords(m) }}</SelectItem>
                </AppSelectContent>
              </Select>
              <div class="flex flex-wrap gap-2">
                <AppButton size="sm" :saving="saving.is('meeting')" :disabled="!meetingPick" data-testid="board-approval-meeting-put" @click="putOnMeeting">
                  Put it on this meeting's agenda
                </AppButton>
                <AppButton v-if="approval.meeting" variant="ghost" size="sm" @click="picking = false">Cancel</AppButton>
              </div>
            </template>
          </div>
        </div>

        <!-- The meeting it is on -->
        <div v-if="approval.meeting && !picking" class="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="board-approval-meeting">
          <p class="t-text">
            <Icon name="lucide:calendar" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
            On the agenda of
            <NuxtLink :to="meetingHref(approval.meeting.id)" class="t-accent-app underline">{{ meetingWords(approval.meeting) }}</NuxtLink>
          </p>
          <div v-if="can.decide && !methodLocked" class="flex gap-2">
            <AppButton variant="ghost" size="sm" data-testid="board-approval-meeting-move" @click="picking = true; loadMeetings()">Move</AppButton>
            <AppButton variant="ghost" size="sm" :saving="saving.is('meeting')" data-testid="board-approval-meeting-off" @click="takeOffMeeting">Take off</AppButton>
          </div>
        </div>

        <!-- A vote: the seats, a director's own vote, closing -->
        <DecisionsBoardVote
          v-if="isVote && voteState && !(approval.method === 'meeting_vote' && !approval.meeting)"
          :state="voteState"
          :meeting-href="approval.meeting ? meetingHref(approval.meeting.id) : null"
          @updated="applyState"
          @reload="load"
        />

        <form v-if="can.decide && approval.method === 'sign_off' && methodChoice === 'sign_off'" :ref="saving.root" class="space-y-3 border-t t-border pt-3" data-testid="board-approval-decide" @submit.prevent="decide">
          <AppSegmentedControl v-model="answer" :items="ANSWERS" size="sm" fill label="The board's answer" data-testid="board-approval-answer" />
          <div>
            <label for="board-approval-note" class="block text-sm font-medium t-text-secondary mb-1">
              {{ noteNeeded ? "Why (needed, so the record explains it)" : "A note for the record (optional)" }}
            </label>
            <AppTextarea
              id="board-approval-note"
              v-model="note"
              rows="2"
              :maxlength="MAX_APPROVAL_NOTE_LENGTH"
              :required="noteNeeded"
              :aria-required="noteNeeded"
              data-testid="board-approval-note-field"
            />
          </div>
          <p v-if="decideError" class="text-sm text-destructive" role="alert">{{ decideError }}</p>
          <AppButton type="submit" size="sm" :variant="answer === 'passed' ? 'default' : 'outline'" :saving="saving.is('decide')" :disabled="!canDecide" data-testid="board-approval-decide-button">
            {{ DECIDE_LABEL[answer] }}
          </AppButton>
        </form>
        <p v-else-if="!can.decide && !isVote" class="type-meta">A board member or an administrator records the board's answer here.</p>
      </template>

      <!-- Approved -->
      <template v-else-if="approval.status === 'passed'">
        <p v-if="!trackSays" class="text-sm t-text" data-testid="board-approval-decided">{{ decidedLine }}</p>
        <p v-if="roll" class="text-sm t-text-secondary" data-testid="board-approval-roll">{{ roll }}</p>
        <p v-if="approval.movedBy || approval.secondedBy" class="type-meta">
          <template v-if="approval.movedBy">Moved by {{ approval.movedBy.name }}.</template>
          <template v-if="approval.secondedBy"> Seconded by {{ approval.secondedBy.name }}.</template>
        </p>
        <p v-if="approval.note" class="text-sm t-text-secondary whitespace-pre-line" data-testid="board-approval-note">{{ approval.note }}</p>
        <p v-if="approval.meeting" class="type-meta" data-testid="board-approval-minutes">
          {{ approval.method === "meeting_vote" ? "In the minutes of" : "To ratify at" }}
          <NuxtLink :to="meetingHref(approval.meeting.id)" class="t-accent-app underline">{{ meetingWords(approval.meeting) }}</NuxtLink
          >{{ approval.method !== "meeting_vote" || read?.minutes?.posted ? "." : ", once its minutes are posted." }}
        </p>
        <div v-if="canRatify" class="space-y-2" data-testid="board-approval-ratify">
          <AppButton v-if="!ratifying" variant="ghost" size="sm" data-testid="board-approval-ratify-open" @click="openRatify">Ratify at a meeting</AppButton>
          <template v-else-if="meetingList">
            <p v-if="!meetingList.length" class="type-meta">No board meeting is coming up. Schedule one on the Meetings page first.</p>
            <template v-else>
              <span id="board-approval-ratify-label" class="block text-sm font-medium t-text-secondary">Ratify at</span>
              <Select v-model="meetingPick">
                <AppSelectTrigger class="w-full" aria-labelledby="board-approval-ratify-label" data-testid="board-approval-ratify-select">
                  <SelectValue placeholder="Choose a meeting" />
                </AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem v-for="m in meetingList" :key="m.id" :value="m.id">{{ meetingWords(m) }}</SelectItem>
                </AppSelectContent>
              </Select>
              <div class="flex flex-wrap gap-2">
                <AppButton size="sm" :saving="saving.is('ratify')" :disabled="!meetingPick" data-testid="board-approval-ratify-button" @click="ratify">Put it on the agenda to ratify</AppButton>
                <AppButton variant="ghost" size="sm" @click="ratifying = false">Cancel</AppButton>
              </div>
            </template>
          </template>
        </div>
        <div class="border-t t-border pt-3 space-y-2">
          <p v-if="approval.project" class="text-sm t-text" data-testid="board-approval-project">
            <Icon name="lucide:kanban-square" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
            Project:
            <NuxtLink :to="buildOrgPath(`/projects/${approval.project.id}`)" class="t-accent-app underline">{{ approval.project.title }}</NuxtLink>
          </p>
          <template v-else-if="can.startProject">
            <p class="type-meta">Next, start the project. You see everything it takes from this decision before anything is made.</p>
            <AppButton size="sm" data-testid="board-approval-start" @click="handoffOpen = true">
              <Icon name="lucide:kanban-square" class="size-4 mr-1.5" aria-hidden="true" />
              Start the project
            </AppButton>
          </template>
          <p v-else-if="!can.projectWrite" class="type-meta" data-testid="board-approval-who-starts">
            Starting the project needs project access. An administrator can start it here.
          </p>
        </div>
      </template>

      <!-- Not approved -->
      <template v-else>
        <p v-if="!trackSays" class="text-sm t-text" data-testid="board-approval-decided">{{ decidedLine }}</p>
        <p v-if="roll" class="text-sm t-text-secondary" data-testid="board-approval-roll">{{ roll }}</p>
        <p v-if="approval.note" class="text-sm t-text-secondary whitespace-pre-line" data-testid="board-approval-note">{{ approval.note }}</p>
      </template>
    </template>

    <DecisionsProjectHandoffSheet v-if="approval && can.startProject" v-model:open="handoffOpen" :approval-id="approval.id" />
  </section>
</template>
