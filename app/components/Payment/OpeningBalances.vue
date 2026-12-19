<!--
  PaymentOpeningBalances — Balances on your first day (package 5.2,
  docs/spec-payments-onboarding.md §3.8), on the opening record. Add Balances
  (admin, the Treasurer) opens the sheet with the newest import's balance
  columns, or a pasted list. Each list sent is one board approval (credits a
  second); they are listed here with where they stand. Reached from the
  import's Check Balances with `?balances=<importId>`.
-->
<script setup lang="ts">
import { centsUsd, longDay, STATUS_LABEL, STATUS_TONE, type OpeningAnswer } from "~/components/Opening/opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer }>();
const emit = defineEmits<{ changed: [] }>();

const route = useRoute();
const sheetOpen = ref(false);
const canAdd = computed(() => props.record.canWrite && !props.record.quickbooksLeads && props.record.state === "open");
const imp = computed(() => props.record.balances?.import ?? null);
const lists = computed(() => (props.record.balances?.lists ?? []).filter((l) => l.status === "proposed" || l.status === "posted"));
const start = computed(() => (props.record.startDate ? longDay(props.record.startDate) : "the start date"));

onMounted(() => {
  if (canAdd.value && route.query.balances) sheetOpen.value = true;
});

// The go-live list's "Balances on your first day" links here (#first-day-balances). The page
// draws this after its read, too late for the router's own scroll, so the section scrolls itself.
const root = ref<HTMLElement | null>(null);
onMounted(() => {
  if (window.location.hash === "#first-day-balances") nextTick(() => root.value?.scrollIntoView({ block: "start" }));
});
</script>

<template>
  <section id="first-day-balances" ref="root" class="ios-card p-4 sm:p-6 space-y-3 scroll-mt-24" data-testid="opening-balances">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="space-y-1 min-w-0">
        <h2 class="type-card t-text">Balances on your first day</h2>
        <p class="text-sm t-text-muted">
          What each home owed before {{ start }}, by fund, from an import or a list. A home already brought forward is not asked again. The board approves the list once.
        </p>
        <p v-if="imp && canAdd" class="text-sm t-text">{{ imp.fileName }} has {{ imp.lines }} balance {{ imp.lines === 1 ? "line" : "lines" }} to check.</p>
      </div>
      <AppButton v-if="canAdd" size="sm" data-testid="opening-balances-add" @click="sheetOpen = true">Add Balances</AppButton>
    </div>

    <p v-if="!lists.length" class="text-sm t-text-muted">None sent yet.</p>
    <ul v-else class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
      <li v-for="l in lists" :key="l.approvalId" class="py-2 flex flex-wrap items-center justify-between gap-3" :data-testid="`opening-balances-list-${l.status}`">
        <span class="t-text">{{ l.credit ? "Credits" : "Balances" }} for {{ l.homes }} {{ l.homes === 1 ? "home" : "homes" }}, <span class="tabular-nums">{{ centsUsd(l.totalCents) }}</span></span>
        <span class="flex items-center gap-3 text-xs t-text-muted">
          <AppStatusDot :tone="STATUS_TONE[l.status] ?? 'neutral'" :label="STATUS_LABEL[l.status] ?? l.status" />
          <span v-if="l.status === 'posted' && l.postedAt">{{ longDay(l.postedAt.slice(0, 10)) }}</span>
        </span>
      </li>
    </ul>

    <PaymentOpeningBalancesSheet
      v-if="canAdd"
      v-model:open="sheetOpen"
      :org-id="orgId"
      :start-date="record.startDate"
      :import-id="imp?.id ?? null"
      :import-name="imp?.fileName ?? null"
      :funds="record.funds"
      @sent="emit('changed')"
    />
  </section>
</template>
