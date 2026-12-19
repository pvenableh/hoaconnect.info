<script setup lang="ts">
/**
 * FinanceApprovalsReview — `Review one by one` on the board's money approvals
 * (docs/plan-ux-rollout.md W3.1, owner decision 1, §2.1). The page's default
 * is its list; this is the opt-in stack over the approvals waiting on the
 * viewer, with the same cards the home shows (`fromApprovals`, HomeNeedCard).
 *
 * Money is never decided on a swipe: a swipe right, Enter or the card's verb
 * only asks the page to open its decide sheet (HomeApproveSheet, Approve or
 * Decline with a note), and the card springs back (`leaves` is false). The
 * card leaves once the sheet has written the decision (`decided`). Later moves
 * a card to the bottom of this pass and has an Undo; a decision has none, as
 * on the home: the sheet is the commit.
 *
 * Renders the mode's button where it is placed (the page header) and the
 * full-screen layer, teleported. The button shows from two approvals up.
 */
import { toast } from "vue-sonner";
import { fromApprovals, type ApprovalRowLike } from "#core/shared/home/need-sources";
import type { NeedItem } from "#core/shared/home/needs";
import type { OpeningBatchLine } from "#core/shared/money/opening-balances";

const props = defineProps<{
  approvals: readonly (ApprovalRowLike & { state?: string })[];
  viewerId?: string | null;
}>();
const emit = defineEmits<{ decide: [approval: ApprovalRowLike] }>();

const open = defineModel<boolean>("open", { default: false });

/** Waiting, and the server says the viewer may decide. */
const deciding = computed(() => props.approvals.filter((a) => a.canDecide && (a.state ?? "pending") === "pending"));
const cards = computed<NeedItem[]>(() => fromApprovals(deciding.value, "board", props.viewerId, new Date()));

/** This pass's order: Later sends a card to the bottom. Keys not in it keep their rank after it. */
const order = ref<string[]>([]);
const items = computed(() => {
  const rank = new Map(order.value.map((k, i) => [k, i]));
  return [...cards.value].sort((a, b) => (rank.get(a.key) ?? -1) - (rank.get(b.key) ?? -1));
});
watch(open, (v) => {
  if (v) order.value = [];
});

const live = ref("");
const said = (t: string) => (/[.?!]$/.test(t) ? t : `${t}.`);
const itemOf = (key: string) => cards.value.find((i) => i.key === key) ?? null;

function onDo(key: string) {
  const item = itemOf(key);
  if (!item) return;
  const approval = deciding.value.find((a) => `approval:${a.id}` === key);
  if (approval) emit("decide", approval);
}

let undoOrder: string[] | null = null;
function onLater(key: string) {
  const item = itemOf(key);
  undoOrder = items.value.map((i) => i.key);
  order.value = [...undoOrder.filter((k) => k !== key), key];
  live.value = item ? `${item.title}: moved to the bottom.` : "";
  toast(`Later: ${item?.title ?? "approval"}`, { action: { label: "Undo", onClick: () => onUndo() }, duration: 6000 });
}

function onUndo() {
  if (!undoOrder) {
    live.value = "Nothing to undo.";
    return;
  }
  order.value = undoOrder;
  undoOrder = null;
  live.value = "Back.";
}

/** The page's sheet wrote a decision on this approval. */
function decided(id: string, decision: "approve" | "reject") {
  const item = itemOf(`approval:${id}`);
  undoOrder = null;
  live.value = item ? said(`${decision === "approve" ? "Approved" : "Declined"}: ${item.title}`) : "";
}
// An opening list's homes on its card (first-day balances, paid-ahead credits): the board sees what it decides.
const LINES_ON_CARD = 5;
const linesOf = (item: NeedItem): OpeningBatchLine[] => {
  const subject = (item.ref as ApprovalRowLike | undefined)?.subject;
  return subject?.type === "opening" && Array.isArray(subject.lines) ? subject.lines : [];
};

defineExpose({ decided });
</script>

<template>
  <AppReviewMode
    v-model:open="open"
    :items="items"
    label="Approvals"
    :live="live"
    @do="onDo"
    @later="onLater"
    @undo="onUndo"
  >
    <template #card="{ item, doIt, later }">
      <HomeNeedCard :item="item" @do="doIt" @later="later">
        <FinanceApprovalOpeningLines v-if="linesOf(item).length" :lines="linesOf(item)" compact :max="LINES_ON_CARD" />
      </HomeNeedCard>
    </template>
    <template #peek="{ item }">
      <HomeNeedCard :item="item" aria-hidden="true" />
    </template>
    <template #row="{ item, doIt, later }">
      <HomeNeedCard :item="item" row @do="doIt" @later="later" />
    </template>
    <template #empty="{ close }">
      <AppEmptyState icon="lucide:circle-check" title="Nothing else needs you" description="Every approval waiting on you has your decision." data-testid="approvals-review-done">
        <template #actions>
          <AppButton class="min-h-11" @click="close">Done</AppButton>
        </template>
      </AppEmptyState>
    </template>
  </AppReviewMode>
</template>
