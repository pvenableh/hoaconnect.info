<!--
  OpeningPaidAhead — Paid ahead before the start (package PB.A,
  docs/plan-past-books-worksheet.md §2.4a), on the opening record. Each list
  the Treasurer sent is one board approval: its homes and amounts, where it
  stands, and while it waits the switch "Hold January notices until
  paid-ahead credits are posted" and Withdraw. Posted lists read as the
  summary "Paid ahead for 2027: $14,280.00, 34 homes". Entering a list is a
  desk job; a phone reads.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsUsd, errorText, fileUrl, longDay, STATUS_LABEL, STATUS_TONE, type OpeningAnswer, type PaidAheadListRow } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer; /** A row keeps saving until this lands. */ reread: () => Promise<unknown> }>();

const phone = usePhoneLayout();
const sheetOpen = ref(false);
const saving = useSaving({ rows: true });
const shown = ref<Set<string>>(new Set());

const lists = computed(() => props.record.paidAhead.lists.filter((l) => l.status === "proposed" || l.status === "posted"));
const closed = computed(() => props.record.paidAhead.lists.length - lists.value.length);
const canEnter = computed(() => props.record.canWrite && !props.record.quickbooksLeads && props.record.paidAhead.homes.length > 0);
const start = computed(() => (props.record.startDate ? longDay(props.record.startDate) : "the start date"));

function toggle(id: string) {
  const s = new Set(shown.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  shown.value = s;
}

async function setHold(l: PaidAheadListRow, hold: boolean) {
  await saving.run(l.approvalId, async () => {
    try {
      await $fetch(`/api/org/money/opening/paid-ahead/${l.approvalId}/hold`, { method: "POST", body: { orgId: props.orgId, hold } });
      toast.success(hold ? "New-bill notices held for these homes" : "New-bill notices no longer held");
      await props.reread();
    } catch (e) {
      toast.error(errorText(e));
    }
  }, { choice: hold });
}

async function withdraw(l: PaidAheadListRow) {
  await saving.run(l.approvalId, async () => {
    try {
      await $fetch(`/api/org/money/opening/paid-ahead/${l.approvalId}/withdraw`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Withdrawn");
      await props.reread();
    } catch (e) {
      toast.error(errorText(e));
    }
  }, { button: "withdraw" });
}
const canWithdraw = (l: PaidAheadListRow) => l.status === "proposed" && (l.mine || props.record.canWrite);
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-3" data-testid="opening-paid-ahead">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="space-y-1 min-w-0">
        <h2 class="type-card t-text">Paid ahead before the start</h2>
        <p class="text-sm t-text-muted">
          Owners who paid before {{ start }} for dues after it. Their money is in the opening bank balance, so each home gets a credit that pays its first bills.
        </p>
        <p v-if="record.paidAhead.summary" class="text-sm font-medium t-text" data-testid="paid-ahead-summary">{{ record.paidAhead.summary }}</p>
      </div>
      <AppButton v-if="canEnter && !phone" size="sm" data-testid="paid-ahead-enter" @click="sheetOpen = true">Enter Paid-Ahead Credits</AppButton>
    </div>

    <p v-if="!lists.length" class="text-sm t-text-muted">
      None yet.<template v-if="canEnter"> Enter them before the first dues run, or owners who paid in December get a January bill.</template>
    </p>
    <ul v-else class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
      <li v-for="l in lists" :key="l.approvalId" class="py-3 space-y-2" :data-testid="`paid-ahead-list-${l.status}`">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 space-y-1">
            <p class="t-text">{{ l.count }} {{ l.count === 1 ? "home" : "homes" }}, <span class="tabular-nums">{{ centsUsd(l.totalCents) }}</span></p>
            <div class="flex flex-wrap items-center gap-3 text-xs t-text-muted">
              <AppStatusDot :tone="STATUS_TONE[l.status] ?? 'neutral'" :label="STATUS_LABEL[l.status] ?? l.status" />
              <span v-if="l.status === 'proposed'">{{ l.approval.progress }}</span>
              <span v-if="l.status === 'posted' && l.postedAt">Posted {{ longDay(l.postedAt.slice(0, 10)) }}</span>
              <span v-if="l.requestedBy">Asked by {{ l.requestedBy }}</span>
              <a v-if="l.documentId" :href="fileUrl(orgId, l.documentId)" target="_blank" rel="noopener" class="t-text-accent hover:underline">The record</a>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <AppButton size="sm" variant="ghost" :aria-expanded="shown.has(l.approvalId)" @click="toggle(l.approvalId)">
              {{ shown.has(l.approvalId) ? "Hide Homes" : "Show Homes" }}
            </AppButton>
            <AppButton v-if="canWithdraw(l)" size="sm" variant="outline" :saving="saving.is(l.approvalId, 'withdraw')" saving-label="Withdrawing…" :disabled="saving.is(l.approvalId)" @click="withdraw(l)">Withdraw</AppButton>
          </div>
        </div>
        <div v-if="l.status === 'proposed'" class="flex items-start justify-between gap-3 rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-3">
          <div class="space-y-0.5 min-w-0">
            <Label :for="`pa-hold-${l.approvalId}`">Hold January notices until paid-ahead credits are posted</Label>
            <p class="text-xs t-text-muted">{{ l.hold ? "No new-bill notice goes to these homes until the board approves." : "These homes get new-bill notices as usual." }}</p>
          </div>
          <AppSwitch
            :id="`pa-hold-${l.approvalId}`"
            :model-value="saving.choice(l.approvalId, l.hold)"
            :disabled="!l.canHold || saving.is(l.approvalId)"
            data-testid="paid-ahead-list-hold"
            @update:model-value="(v: boolean) => setHold(l, v)"
          />
        </div>
        <ul v-if="shown.has(l.approvalId)" class="text-sm divide-y divide-black/[0.04] dark:divide-white/[0.06]">
          <li v-for="x in l.lines" :key="x.id" class="flex items-start justify-between gap-3 py-1.5">
            <span class="min-w-0">
              <span class="t-text">{{ x.home }}</span><span v-if="x.household" class="t-text-muted"> · {{ x.household }}</span>
              <span class="block text-xs t-text-muted truncate">{{ x.reason }}</span>
            </span>
            <span class="tabular-nums t-text">{{ centsUsd(x.cents) }}</span>
          </li>
        </ul>
      </li>
    </ul>
    <p v-if="closed" class="text-xs t-text-muted">{{ closed }} withdrawn or rejected {{ closed === 1 ? "list" : "lists" }} not shown.</p>
    <AppDeskOnly v-if="phone && canEnter" label="Enter paid-ahead credits on a computer" />

    <OpeningPaidAheadSheet v-if="!phone && canEnter" v-model:open="sheetOpen" :org-id="orgId" :record="record" @asked="reread()" />
  </section>
</template>
