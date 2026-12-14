<script setup lang="ts">
/**
 * HomeApproveSheet — decide one money approval from the home's stack
 * (docs/plan-home-hybrid.md (b) "Sheets"). Approve or Decline with an optional
 * note, through the same call the Approvals page makes (useApprovalDecide).
 * Money is never decided on a swipe: the card's verb opens this sheet, and the
 * sheet is `persistent` while the decision is being written.
 */
import { approvalHeadline } from "#core/shared/money/approval-headline";
import { waitingOnWords } from "#core/shared/money/waiting-on";
import type { ApprovalRowLike } from "#core/shared/home/need-sources";

const props = withDefaults(defineProps<{
  open: boolean;
  approval: ApprovalRowLike | null;
  organizationId: string | null | undefined;
  viewerId?: string | null;
  /** The "full record is on the Approvals page" line; off on that page itself. */
  recordLink?: boolean;
}>(), { viewerId: null, recordLink: true });
const emit = defineEmits<{ "update:open": [open: boolean]; decided: [decision: "approve" | "reject"] }>();

const { decide, busy } = useApprovalDecide(() => props.organizationId);
const note = ref("");
watch(
  () => [props.open, props.approval?.id],
  () => (note.value = ""),
);

const amount = computed(() => {
  const n = Number(props.approval?.subject?.amount);
  return Number.isFinite(n) && props.approval?.subject?.amount != null
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n)
    : null;
});
const waiting = computed(() =>
  props.approval?.waiting_on?.length ? `Waiting on ${waitingOnWords(props.approval.waiting_on, props.viewerId)}` : props.approval?.progress ?? null,
);
const working = computed(() => !!props.approval && busy.value === props.approval.id);
/** The button that was pressed: only it says "Saving…" (7.3's walk saw Approve say it while a Decline saved). */
const choice = ref<"approve" | "reject" | null>(null);

async function choose(decision: "approve" | "reject") {
  if (!props.approval || working.value) return;
  choice.value = decision;
  if (await decide(props.approval.id, decision, note.value)) {
    emit("update:open", false);
    emit("decided", decision);
  }
}
</script>

<template>
  <AppBottomSheet
    :open="open"
    :title="approval ? approvalHeadline(approval.kind as any, approval.subject) : 'Approval'"
    :description="[amount, waiting].filter(Boolean).join(' · ') || undefined"
    :persistent="working"
    @update:open="emit('update:open', $event)"
  >
    <form v-if="approval" class="space-y-4 p-1" data-testid="home-approve-sheet" @submit.prevent="choose('approve')">
      <div class="space-y-1.5">
        <label for="approve-note" class="text-sm font-medium t-text">Note (optional)</label>
        <AppTextarea id="approve-note" v-model="note" rows="3" placeholder="Anything the others should know" data-testid="home-approve-note" />
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <AppButton type="button" variant="ghost" :disabled="working" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="button" variant="outline" :disabled="working" data-testid="home-approve-decline" @click="choose('reject')">{{ working && choice === "reject" ? "Saving…" : "Decline" }}</AppButton>
        <AppButton type="submit" :disabled="working" data-testid="home-approve-submit">{{ working && choice === "approve" ? "Saving…" : "Approve" }}</AppButton>
      </div>
      <p v-if="recordLink" class="text-xs t-text-muted">
        The full record is on the
        <NuxtLink :to="useOrgNavigation().buildOrgPath('/approvals')" class="underline underline-offset-4">Approvals page</NuxtLink>.
      </p>
    </form>
  </AppBottomSheet>
</template>
