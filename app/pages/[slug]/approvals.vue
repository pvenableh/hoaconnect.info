<script setup lang="ts">
/**
 * Approvals — money waiting on the board (docs/spec-money-approvals.md,
 * registry entry `money-approvals`, needs money:read).
 *
 * Every board seat sees what is waiting, who has decided and what each item
 * still needs. Approve and Reject show only where the server says
 * `canDecide`, and the server decides again on POST: the rule
 * (core/shared/money/approval-rule.ts) waits on two of the operating
 * committee, or a board majority, never on whoever asked or reshaped it, and
 * never on an admin as an admin.
 *
 * Phone-first (docs/plan-ux-rollout.md W3.1): the list is the default; a card's
 * Decide opens the decide sheet (HomeApproveSheet, the home's), where Approve
 * and Decline both live, with a note. `Review one by one` in the header opens
 * the stack over the approvals waiting on you (FinanceApprovalsReview). Money is
 * never on a swipe: a swipe there only opens the same sheet.
 *
 * W6.1: what waits on you comes first, then the oldest (`orderApprovals`).
 * `Review one by one` shows only to a board seat (owner decision 1): admins
 * and managers who read money without a seat get the list and nothing else.
 * At the desk (1024 px up) the page is two panes, the list beside the open
 * approval with who has decided; j / k move, Enter decides, as in W5.5.
 */
import type { TransferKind } from "#core/shared/funds/bank-move";
import type { OpeningBatchLine } from "#core/shared/money/opening-balances";
import { approvalHeadline, closedOnCharge } from "#core/shared/money/approval-headline";
import { approvalAge, orderApprovals } from "#core/shared/money/approval-order";
import { LIST_KEYS, stepRow } from "#core/shared/shortcuts";
import type { ApprovalPlanSubject } from "~/components/Finance/ApprovalPlan.vue";

definePageMeta({
  middleware: ["nav-gate"],
  layout: "auth",
});

interface Person { userId: string; name: string; office?: string | null }
interface ApprovalItem {
  id: string;
  kind: "spend" | "void" | "waive" | "move" | "transfer" | "opening" | "credit" | "refund" | "plan";
  round: number;
  state: "pending" | "approved" | "rejected" | "cannot_approve" | "superseded";
  mode: "committee" | "majority";
  needed: number;
  approvals: number;
  rejections: number;
  remaining: number;
  progress: string;
  smallBoard: boolean;
  adminStandIn?: boolean;
  reason: string | null;
  date_created: string | null;
  decided_at: string | null;
  requested_by: Person | null;
  excluded: Person[];
  waiting_on: Person[];
  decisions: { id: string; decision: "approve" | "reject"; note: string | null; date_created: string | null; office: string | null; name: string }[];
  subject:
    | (ApprovalPlanSubject & { phrase: string })
    | { type: "credit" | "refund"; id: string; phrase: string; amount: number | null; applyNow?: boolean; execution: { executedAt: string | null; error: string | null } }
    | { type: "opening"; id: string; kind: string; phrase: string; amount: number | null; reason: string | null; documentId: string | null; documentLabel: string; status: string | null; homes?: number; lines?: OpeningBatchLine[] }
    | { type: "transfer"; id: string; transferKind: TransferKind; from: string | null; to: string | null; amount: number | null; reason: string | null; status: string | null }
    | { type: "expense"; id: string; title: string; vendor: string | null; amount: number | null; status: string | null; paid_without_approval: boolean }
    | {
        type: "charge";
        id: string;
        title: string;
        amount: number | null;
        amount_remaining: number | null;
        status: string | null;
        household: string | null;
        waive_amount: number | null;
        late_fees: number;
        move: { from: string | null; to: string | null } | null;
      }
    | null;
  canDecide: boolean;
}

const { selectedOrgId } = await useSelectedOrg();
const { user } = useDirectusAuth();

const view = ref<string>("open");
const { data, status, refresh } = await useAsyncData(
  () => `money-approvals-${selectedOrgId.value}-${view.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<{ approvals: ApprovalItem[]; awaitingMe: number; boardSeat?: boolean }>("/api/org/money/approvals", { query: { orgId: selectedOrgId.value, view: view.value } })
      : Promise.resolve({ approvals: [] as ApprovalItem[], awaitingMe: 0, boardSeat: false }),
  { watch: [selectedOrgId, view], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");
const items = computed(() => orderApprovals(data.value?.approvals ?? []));
/** Review one by one is the board's (decision 1). */
const boardSeat = computed(() => !!data.value?.boardSeat);
const views = computed(() => [
  { value: "open", label: "Waiting" },
  { value: "awaiting-me", label: "Needs me", count: data.value?.awaitingMe ?? 0 },
  { value: "all", label: "All" },
]);

const fdate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

const headline = (a: ApprovalItem) => approvalHeadline(a.kind, a.subject);
/** The board may change a waiting plan's payments before deciding (spec-payment-plans §5.2). */
const canChangePlan = (a: ApprovalItem) => a.state === "pending" && (a.canDecide || boardSeat.value);
const paidEarly = (a: ApprovalItem) => a.subject?.type === "expense" && a.subject.paid_without_approval;

const KIND_LABEL: Record<string, string> = { spend: "Spending", void: "Void", waive: "Waiver", move: "Move", transfer: "Fund transfer", opening: "Opening adjustment", credit: "Credit", refund: "Refund", plan: "Payment plan" };
const STATE_LABEL: Record<string, string> = {
  pending: "Waiting",
  approved: "Approved",
  rejected: "Rejected",
  cannot_approve: "Cannot be approved",
  superseded: "Replaced by a new round",
};
// A waiver or move closes without a new round: its charge was settled first.
const stateLabel = (a: ApprovalItem) => (closedOnCharge(a.kind, a.state) ? "Closed: the charge was settled" : STATE_LABEL[a.state]);
const STATE_CLASS: Record<string, string> = {
  pending: "bg-info/15 text-info",
  approved: "bg-success/15 text-success",
  rejected: "bg-destructive/15 text-destructive",
  cannot_approve: "bg-warning/15 text-warning",
  superseded: "t-bg-subtle t-text-muted",
};

/** The approval the decide sheet is open for (from a card's Decide or the review stack). */
// allow-saving-state: which approval the sheet is open for, not a save
const deciding = ref<ApprovalItem | null>(null);
const reviewing = ref(false);
const review = ref<{ decided: (id: string, decision: "approve" | "reject") => void } | null>(null);
/** Decided here: out of the stack and the Decide buttons at once, before the refresh lands. */
const decidedIds = ref(new Set<string>());
const shown = computed(() => items.value.map((a) => (decidedIds.value.has(a.id) ? { ...a, canDecide: false } : a)));

/** The sheet closes before it says `decided`, so the id is kept apart from `deciding`. */
let decidingId: string | null = null;
const openDecide = (a: ApprovalItem) => {
  decidingId = a.id;
  deciding.value = a;
};
async function onDecided(decision: "approve" | "reject") {
  const id = decidingId;
  decidingId = null;
  if (!id) return;
  decidedIds.value = new Set(decidedIds.value).add(id);
  review.value?.decided(id, decision);
  await refresh();
}
watch(data, () => (decidedIds.value = new Set()));

const STATE_TONE: Record<string, "neutral" | "good" | "warn" | "bad" | "info"> = {
  pending: "info",
  approved: "good",
  rejected: "bad",
  cannot_approve: "warn",
  superseded: "neutral",
};
const waitsOnMe = (a: ApprovalItem) => a.canDecide && a.state === "pending";
const rowMeta = (a: ApprovalItem) =>
  [KIND_LABEL[a.kind], waitsOnMe(a) ? "Needs you" : a.state === "pending" ? a.progress : stateLabel(a), approvalAge(a.date_created)].filter(Boolean).join(" · ");

// ── The desk: list beside the open approval (W6.1) ───────────────────────────
const openId = ref<string | null>(null);
const open = computed(() => shown.value.find((a) => a.id === openId.value) ?? shown.value[0] ?? null);
watch(shown, (list) => {
  if (openId.value && !list.some((a) => a.id === openId.value)) openId.value = list[0]?.id ?? null;
});
const deskEl = ref<HTMLElement | null>(null);
const desk = useMediaQuery("(min-width: 1024px)");
const modalOpen = () => !!document.querySelector('[aria-modal="true"], [role="alertdialog"], [role="dialog"]');
const deskLive = () => import.meta.client && desk.value && !!deskEl.value?.isConnected && !modalOpen() && !reviewing.value;
const deskRows = () => [...(deskEl.value?.querySelectorAll<HTMLElement>("[data-approval-row]") ?? [])];
function moveRow(dir: 1 | -1) {
  const list = shown.value;
  // Nothing picked yet (the first is only shown): j starts at the top.
  const at = openId.value ? list.findIndex((a) => a.id === openId.value) : -1;
  const next = list[stepRow(at, list.length, dir)];
  if (!next) return;
  openId.value = next.id;
  nextTick(() => {
    const el = deskRows().find((r) => r.dataset.approvalRow === next.id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  });
}
useShortcuts([
  { ...LIST_KEYS.next, when: deskLive, run: () => moveRow(1) },
  { ...LIST_KEYS.prev, when: deskLive, run: () => moveRow(-1) },
  {
    ...LIST_KEYS.open,
    label: "Decide",
    when: () => deskLive() && !!open.value && waitsOnMe(open.value),
    // Enter on a button is the button's own; this decides from a row or the page.
    claim: () => {
      const active = document.activeElement as HTMLElement | null;
      return !active || active === document.body || !!active.dataset?.approvalRow;
    },
    run: () => open.value && openDecide(open.value),
  },
]);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Approvals"
        description="Money going out needs two of the President, Treasurer and Secretary, or a majority of the board, and never the person who asked for it."
      >
        <!-- Always given (AppPageHeader reads its slots once); the button shows itself from two approvals. -->
        <template #actions>
          <GuidePanel screen="money-approvals" />
          <ClientOnly>
            <FinanceApprovalsReview
              v-if="boardSeat"
              ref="review"
              v-model:open="reviewing"
              :approvals="shown"
              :viewer-id="user?.id"
              @decide="(a) => openDecide(a as ApprovalItem)"
            />
          </ClientOnly>
        </template>
      </AppPageHeader>

      <AppTabLine v-model="view" :items="views" label="Which approvals" />

      <div v-if="pending && !items.length" class="ios-card p-6 t-text-muted text-sm">Loading…</div>

      <AppEmptyState
        v-else-if="!items.length"
        icon="lucide:clipboard-check"
        :title="view === 'awaiting-me' ? 'Nothing needs you' : view === 'open' ? 'Nothing is waiting' : 'No approvals yet'"
        description="When someone submits an expense, asks to void one, asks to waive or move a charge, asks for a payment plan, or proposes moving money between funds, it appears here."
      />

      <template v-else>
        <!-- Phone and tablet: one card per approval (W3.1). -->
        <div class="space-y-4 lg:hidden">
          <article v-for="a in shown" :key="a.id" class="ios-card p-5 space-y-3" data-record-row>
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <p class="text-xs uppercase tracking-wide t-text-muted">
                  {{ KIND_LABEL[a.kind] }}<template v-if="a.round > 1"> · Round {{ a.round }}</template>
                  <template v-if="a.date_created"> · {{ fdate(a.date_created) }}</template>
                </p>
                <h2 class="font-semibold t-text">{{ headline(a) }}</h2>
                <p v-if="a.requested_by" class="text-sm t-text-muted">Asked by {{ a.requested_by.name }}</p>
                <p v-if="a.reason" class="text-sm t-text">“{{ a.reason }}”</p>
              </div>
              <div v-if="!(view === 'open' && a.state === 'pending') || paidEarly(a)" class="flex flex-col items-end gap-1">
                <!-- Under "Waiting" every card is waiting; the pill speaks only where states mix. -->
                <span v-if="!(view === 'open' && a.state === 'pending')" class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium" :class="STATE_CLASS[a.state]">{{ stateLabel(a) }}</span>
                <span v-if="paidEarly(a)" class="inline-flex items-center gap-1 bg-warning/15 text-warning rounded-md px-2 py-0.5 text-xs font-medium">
                  <Icon name="lucide:alert-triangle" class="w-3 h-3" />Paid before approval
                </span>
              </div>
            </div>

            <FinanceApprovalOpeningLines v-if="a.subject?.type === 'opening' && a.subject.lines?.length" :lines="a.subject.lines" />
            <FinanceApprovalPlan v-if="a.subject?.type === 'plan'" :subject="a.subject" :org-id="selectedOrgId" :can-change="canChangePlan(a)" @changed="refresh()" />
            <FinanceApprovalBody :approval="a" :viewer-id="user?.id" />
            <FinanceApprovalCarryOut :approval="a" :org-id="selectedOrgId" @retried="refresh()" />

            <!-- One verb: Approve and Decline are both in the sheet, with a note. -->
            <div v-if="waitsOnMe(a)" class="flex justify-end pt-1">
              <AppButton class="min-h-11 w-full sm:w-auto" data-testid="approval-decide" @click="openDecide(a)">Decide</AppButton>
            </div>
          </article>
        </div>

        <!-- The desk: the list beside the open approval (W6.1). -->
        <div ref="deskEl" class="hidden lg:grid grid-cols-[minmax(0,24rem)_minmax(0,1fr)] gap-6 items-start" data-testid="approvals-desk">
          <AppGroupedList as="ul" aria-label="Approvals">
            <li v-for="a in shown" :key="a.id">
              <AppGroupedRow
                button
                :title="headline(a)"
                :meta="rowMeta(a)"
                :status="waitsOnMe(a) ? 'warn' : a.state === 'approved' ? 'ok' : a.state === 'rejected' ? 'bad' : 'neutral'"
                :status-label="waitsOnMe(a) ? 'Needs you' : stateLabel(a)"
                :data-approval-row="a.id"
                :aria-current="open?.id === a.id ? 'true' : undefined"
                :class="{ 'approvals-row--open': open?.id === a.id }"
                @click="openId = a.id"
              />
            </li>
          </AppGroupedList>

          <section v-if="open" class="ios-card p-6 space-y-4 sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-live="polite" data-testid="approval-detail">
            <div class="space-y-1">
              <p class="type-meta t-text-muted">
                {{ KIND_LABEL[open.kind] }}<template v-if="open.round > 1"> · Round {{ open.round }}</template>
                <template v-if="open.date_created"> · {{ fdate(open.date_created) }}</template>
              </p>
              <h2 class="type-section t-text">{{ headline(open) }}</h2>
              <p v-if="open.requested_by" class="text-sm t-text-muted">Asked by {{ open.requested_by.name }}</p>
              <p v-if="open.reason" class="text-sm t-text">“{{ open.reason }}”</p>
              <a
                v-if="open.subject?.type === 'opening' && open.subject.documentId"
                :href="`/api/org/money/opening/files/${open.subject.documentId}?orgId=${selectedOrgId}`"
                target="_blank"
                rel="noopener"
                class="text-sm t-text-accent hover:underline inline-flex items-center gap-1"
                data-testid="approval-opening-document"
              ><Icon name="lucide:file-text" class="w-4 h-4" />{{ open.subject.documentLabel }}</a>
              <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <AppStatusDot :tone="STATE_TONE[open.state] ?? 'neutral'" :label="stateLabel(open)" />
                <span v-if="paidEarly(open)" class="type-meta text-warning inline-flex items-center gap-1">
                  <Icon name="lucide:alert-triangle" class="w-3 h-3" />Paid before approval
                </span>
              </div>
            </div>

            <FinanceApprovalOpeningLines v-if="open.subject?.type === 'opening' && open.subject.lines?.length" :lines="open.subject.lines" />
            <FinanceApprovalPlan v-if="open.subject?.type === 'plan'" :key="open.id" :subject="open.subject" :org-id="selectedOrgId" :can-change="canChangePlan(open)" @changed="refresh()" />
            <FinanceApprovalBody :approval="open" :viewer-id="user?.id" heading />
            <FinanceApprovalCarryOut :key="open.id" :approval="open" :org-id="selectedOrgId" @retried="refresh()" />

            <div v-if="waitsOnMe(open)" class="flex justify-end">
              <AppButton class="min-h-11" data-testid="approval-decide-desk" @click="openDecide(open)">Decide</AppButton>
            </div>
          </section>
        </div>
      </template>
    </PageContainer>

    <HomeApproveSheet
      :open="!!deciding"
      :approval="deciding"
      :organization-id="selectedOrgId"
      :viewer-id="user?.id"
      :record-link="false"
      @update:open="(v: boolean) => !v && (deciding = null)"
      @decided="onDecided"
    />
  </div>
</template>

<style scoped>
.approvals-row--open {
  background: color-mix(in srgb, var(--primary) 8%, transparent);
}
</style>
