<!--
  DecisionsBoardApproval — a closed decision taken to the board
  (docs/spec-decision-track.md, slice 1: the hand-off).

  Not sent yet: with a chosen option, the outcome and the motion (editable) and
  "Send to the board"; otherwise a quiet "Send to the board anyway" where the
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
import type { ApprovalOptionChoice, BoardApprovalStatus, DecisionApprovalRead } from "#core/app/composables/useBoardApprovals";
import { approvalRefusal } from "#core/app/composables/useBoardApprovals";
import { MAX_APPROVAL_NOTE_LENGTH, MAX_MOTION_LENGTH } from "#core/shared/track/records";
import { formatCost } from "#core/shared/track/handoff";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ pollId: string }>();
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
const ownWords = (o: ApprovalOptionChoice) => o.motion.replace(/, as chosen (by the owners|in the vote)$/, "");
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
const decidedLine = computed(() => {
  const a = approval.value;
  if (!a) return "";
  const verb = a.status === "passed" ? "Approved" : a.status === "failed" ? "Not approved" : "Tabled";
  const by = a.decidedByName ? ` by ${a.decidedByName}` : "";
  const on = a.decidedAt ? ` on ${day(a.decidedAt)}` : "";
  return `${verb}${by}${on}.`;
});
</script>

<template>
  <section v-if="shown" class="ios-card p-4 sm:p-5 space-y-4" aria-labelledby="board-approval" data-testid="board-approval">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="board-approval" class="type-card t-text">Board approval</h2>
      <AppStatusDot v-if="approval" :tone="STATUS[approval.status].tone" :label="STATUS[approval.status].label" data-testid="board-approval-status" />
    </div>

    <!-- Not sent yet, with an option the voters chose -->
    <template v-if="!approval && chosen">
      <p class="text-sm t-text" data-testid="board-approval-outcome">{{ decision?.sentence }}</p>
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
      <p class="text-sm t-text-secondary" data-testid="board-approval-outcome">{{ decision?.sentence }}</p>
      <template v-if="can.decide">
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
        <form v-if="can.decide" :ref="saving.root" class="space-y-3 border-t t-border pt-3" data-testid="board-approval-decide" @submit.prevent="decide">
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
        <p v-else class="type-meta">A board member or an administrator records the board's answer here.</p>
      </template>

      <!-- Approved -->
      <template v-else-if="approval.status === 'passed'">
        <p class="text-sm t-text" data-testid="board-approval-decided">{{ decidedLine }}</p>
        <p v-if="approval.note" class="text-sm t-text-secondary whitespace-pre-line" data-testid="board-approval-note">{{ approval.note }}</p>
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
            Starting the project needs project access: an administrator, or whoever works Projects. They can start it from this page.
          </p>
        </div>
      </template>

      <!-- Not approved -->
      <template v-else>
        <p class="text-sm t-text" data-testid="board-approval-decided">{{ decidedLine }}</p>
        <p v-if="approval.note" class="text-sm t-text-secondary whitespace-pre-line" data-testid="board-approval-note">{{ approval.note }}</p>
      </template>
    </template>

    <DecisionsProjectHandoffSheet v-if="approval && can.startProject" v-model:open="handoffOpen" :approval-id="approval.id" />
  </section>
</template>
