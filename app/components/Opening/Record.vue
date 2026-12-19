<!--
  OpeningRecord — the books once opened (package 4.11, docs/spec-payments-desk.md
  §21.4): the statements, each fund's opening now, the opening balance under
  review, the files, and every adjustment with where it stands. Ask for an
  Adjustment and Bring Forward a Balance go to the board (money:bill); Withdraw
  is the asker's or an admin's while the board has not decided. Download the
  Opening File is the accountant's zip. On a phone the read view stays, with
  Ask for an Adjustment; the rest is a desk job.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dayBefore } from "#core/shared/money/opening";
import { centsUsd, errorText, fileUrl, longDay, STATUS_LABEL, STATUS_TONE, type OpeningAdjustmentRow, type OpeningAnswer } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer; /** A row keeps saving until this lands. */ reread: () => Promise<unknown> }>();

const phone = usePhoneLayout();
const askOpen = ref(false);
const bringOpen = ref(false);
const saving = useSaving({ rows: true });

const zipUrl = computed(() => `/api/org/money/opening/file.zip?orgId=${encodeURIComponent(props.orgId)}`);
const startWords = computed(() => (props.record.startDate ? longDay(props.record.startDate) : ""));
const lineZero = computed(() => props.record.underReviewCents === 0);
const fundsIn = computed(() => props.record.funds.filter((f) => f.status === "active" || f.openingNowCents !== 0));

async function withdraw(a: OpeningAdjustmentRow) {
  await saving.run(a.id, async () => {
    try {
      await $fetch(`/api/org/money/opening/adjustments/${a.id}/withdraw`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Withdrawn");
      await props.reread();
    } catch (e) {
      toast.error(errorText(e));
    }
  });
}
const canWithdraw = (a: OpeningAdjustmentRow) => a.status === "proposed" && (a.mine || props.record.canWrite);
</script>

<template>
  <div class="space-y-6" data-testid="opening-record">
    <section class="ios-card p-4 sm:p-6 space-y-2">
      <p class="text-xs uppercase tracking-wide t-text-muted">Books start</p>
      <p class="type-card t-text">{{ startWords }}</p>
      <p v-if="record.openedBy || record.openedAt" class="text-sm t-text-muted">
        Opened<template v-if="record.openedBy"> by {{ record.openedBy }}</template><template v-if="record.openedAt"> on {{ longDay(record.openedAt.slice(0, 10)) }}</template>.
      </p>
      <p v-if="record.note" class="text-sm t-text">{{ record.note }}</p>
    </section>

    <section class="ios-card p-4 sm:p-6 space-y-3" data-testid="opening-record-line">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="type-card t-text">Opening balance under review</h2>
        <p class="text-xl font-semibold tabular-nums t-text" data-testid="opening-line-under-review">{{ centsUsd(record.underReviewCents) }}</p>
      </div>
      <p v-if="lineZero" class="text-sm t-text-muted">Every opening dollar is in a fund.</p>
      <p v-else class="text-sm t-text-muted">
        Money the statements show that is not yet in a fund. It is not spendable: ask the board to move it to a fund, or to correct a statement, once the accountant confirms where it belongs.
      </p>
      <p v-if="record.negativeLine" class="text-sm text-destructive">{{ record.negativeLine }}</p>
      <div class="flex flex-wrap gap-2 pt-1">
        <AppButton v-if="record.canWrite && !record.quickbooksLeads" size="sm" data-testid="opening-ask" @click="askOpen = true">Ask for an Adjustment</AppButton>
        <template v-if="!phone">
          <AppButton v-if="record.canWrite && !record.quickbooksLeads" size="sm" variant="outline" data-testid="opening-bring" @click="bringOpen = true">Bring Forward a Balance</AppButton>
          <AppButton size="sm" variant="outline" as="a" :href="zipUrl" data-testid="opening-zip"><Icon name="lucide:download" class="w-4 h-4 mr-1.5" />Download the Opening File</AppButton>
        </template>
      </div>
      <p v-if="record.quickbooksLeads" class="text-sm t-text-muted">QuickBooks keeps the books for this community, so openings are changed there.</p>
    </section>

    <div class="grid gap-6 lg:grid-cols-2">
      <section class="ios-card p-4 sm:p-6 space-y-3">
        <!-- The statements are the day before the start, as the setup named them (Setup.vue). -->
        <h2 class="type-card t-text">Bank statements, {{ record.startDate ? longDay(dayBefore(record.startDate)) : "" }}</h2>
        <ul class="divide-y divide-black/[0.06] dark:divide-white/[0.08] text-sm">
          <li v-for="(l, i) in record.statementLines" :key="i" class="flex items-center justify-between gap-3 py-2">
            <span class="t-text truncate">{{ l.label || "Account" }}<span v-if="l.mask" class="t-text-muted"> ··{{ l.mask }}</span></span>
            <span class="tabular-nums t-text">{{ centsUsd(l.endingCents - l.unclearedCents + l.inTransitCents) }}</span>
          </li>
        </ul>
        <p class="text-sm font-medium t-text tabular-nums text-right">Statements total {{ centsUsd(record.statementTotalCents) }}</p>
      </section>

      <section class="ios-card p-4 sm:p-6 space-y-3">
        <h2 class="type-card t-text">Funds at the start</h2>
        <ul class="divide-y divide-black/[0.06] dark:divide-white/[0.08] text-sm">
          <li v-for="f in fundsIn" :key="f.id" class="flex items-center justify-between gap-3 py-2" :data-testid="`opening-record-fund-${f.kind ?? f.id}`">
            <span class="t-text truncate">{{ f.name }}</span>
            <span class="tabular-nums t-text">
              {{ centsUsd(f.openingNowCents) }}
              <span v-if="f.openingNowCents !== f.enteredCents" class="block text-xs t-text-muted text-right">entered {{ centsUsd(f.enteredCents) }}</span>
            </span>
          </li>
          <li class="flex items-center justify-between gap-3 py-2">
            <span class="t-text-muted">Under review</span>
            <span class="tabular-nums t-text-muted">{{ centsUsd(record.underReviewCents) }}</span>
          </li>
        </ul>
      </section>
    </div>

    <section v-if="record.files.length" class="ios-card p-4 sm:p-6 space-y-2">
      <h2 class="type-card t-text">Files</h2>
      <ul class="text-sm space-y-1">
        <li v-for="f in record.files" :key="f.id" class="flex items-center gap-2">
          <Icon name="lucide:file-text" class="w-4 h-4 t-text-muted" />
          <a :href="fileUrl(orgId, f.id)" target="_blank" rel="noopener" class="t-text-accent hover:underline">{{ f.label }}</a>
        </li>
      </ul>
    </section>

    <section class="ios-card p-4 sm:p-6 space-y-3" data-testid="opening-adjustments">
      <h2 class="type-card t-text">Adjustments</h2>
      <p v-if="!record.adjustments.length" class="text-sm t-text-muted">None yet. An adjustment moves money from under review to a fund, corrects a statement figure, or brings an owner's balance forward. The board approves each one.</p>
      <ul v-else class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
        <li v-for="a in record.adjustments" :key="a.id" class="py-3 flex flex-wrap items-start justify-between gap-3" :data-testid="`opening-adjustment-${a.status}`">
          <div class="min-w-0 space-y-1">
            <p class="t-text">{{ a.phrase }}</p>
            <p class="text-sm t-text-muted">{{ a.reason }}</p>
            <div class="flex flex-wrap items-center gap-3 text-xs t-text-muted">
              <AppStatusDot :tone="STATUS_TONE[a.status] ?? 'neutral'" :label="STATUS_LABEL[a.status] ?? a.status" />
              <span v-if="a.status === 'proposed' && a.approval">{{ a.approval.progress }}</span>
              <span v-if="a.status === 'posted' && a.postedAt">{{ longDay(a.postedAt.slice(0, 10)) }}</span>
              <a v-if="a.documentId" :href="fileUrl(orgId, a.documentId)" target="_blank" rel="noopener" class="t-text-accent hover:underline">{{ a.documentLabel }}</a>
            </div>
          </div>
          <AppButton v-if="canWithdraw(a)" size="sm" variant="outline" :saving="saving.is(a.id)" saving-label="Withdrawing…" @click="withdraw(a)">Withdraw</AppButton>
        </li>
      </ul>
    </section>

    <PaymentOpeningBalances :org-id="orgId" :record="record" @changed="reread()" />

    <OpeningPaidAhead :org-id="orgId" :record="record" :reread="reread" />

    <AppDeskOnly v-if="phone" label="Bring a balance forward or download the opening file on a computer" />

    <OpeningAdjustmentSheet v-model:open="askOpen" :org-id="orgId" :record="record" @asked="reread()" />
    <OpeningBroughtForwardSheet v-if="!phone" v-model:open="bringOpen" :org-id="orgId" :record="record" @asked="reread()" />
  </div>
</template>
