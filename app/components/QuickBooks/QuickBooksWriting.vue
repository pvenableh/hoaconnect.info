<!--
  QuickBooksWriting — start, pause, the start date and what the first pass will
  write (docs/spec-quickbooks-push.md §7.1). Admin only.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars } from "#core/shared/quickbooks/push-words";
import { errorOf, fdate } from "./quickbooks";

const props = defineProps<{ orgId: string; state: string; from: string | null }>();
const emit = defineEmits<{ changed: [] }>();

type Summary = Partial<Record<string, { count: number; cents: number }>>;
const day = ref(props.from ?? new Date().toISOString().slice(0, 10));
const preview = ref<{ summary: Summary; missing: string[]; unmatched: number } | null>(null);
const NOUNS: Record<string, string> = { invoice: "invoices", payment: "payments", credit: "credits", payout: "payouts", fund_transfer: "fund transfers", money_back: "refunds", fee: "fee entries" };
const planned = computed(() =>
  Object.entries(preview.value?.summary ?? {})
    .filter(([kind, v]) => NOUNS[kind] && v?.count)
    .map(([kind, v]) => `${v!.count} ${NOUNS[kind]}, ${dollars(v!.cents)}`)
    .join("; "),
);

const saving = useSaving();
async function post(key: string, body: Record<string, unknown>, done: (r: any) => void) {
  await saving.run(key, async () => {
    try {
      done(await $fetch("/api/org/quickbooks/push", { method: "POST", body: { orgId: props.orgId, ...body } }));
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
const look = () => post("preview", { state: "on", from: day.value, preview: true }, (r) => (preview.value = r));
const start = () => post("start", { state: "on", from: day.value }, () => emit("changed"));
const pause = () => post("pause", { state: "paused" }, () => emit("changed"));
watch(day, () => (preview.value = null));
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-3" data-testid="qbo-writing" aria-labelledby="qbo-writing-title">
    <h3 id="qbo-writing-title" class="type-card t-text">Writing to QuickBooks</h3>

    <template v-if="state === 'on'">
      <p class="text-sm">On, for everything dated {{ from ? fdate(from) : "" }} or later.</p>
      <AppButton variant="outline" :saving="saving.is('pause')" :disabled="saving.active.value" data-testid="qbo-pause" @click="pause">Pause</AppButton>
    </template>

    <template v-else>
      <p class="text-sm t-text-muted">
        <template v-if="state === 'paused'">Paused. Nothing is sent; what is new is kept in line.</template>
        <template v-else>Balances from before this date are your bookkeeper's to enter.</template>
      </p>
      <div v-if="!from" class="space-y-1">
        <label for="qbo-from" class="text-sm font-medium">Start date</label>
        <DateInput id="qbo-from" v-model="day" class="max-w-48" />
        <GuideHint id="qb-start" />
      </div>
      <template v-if="preview">
        <p class="text-sm" data-testid="qbo-preview">The first pass writes {{ planned || "nothing yet" }}.</p>
        <p v-if="preview.unmatched" class="type-meta">{{ preview.unmatched }} wait for a household to be matched.</p>
        <ul v-if="preview.missing.length" class="text-sm text-destructive"><li v-for="m in preview.missing" :key="m">{{ m }}</li></ul>
      </template>
      <div class="flex flex-wrap gap-2">
        <AppButton variant="outline" :saving="saving.is('preview')" :disabled="saving.active.value" data-testid="qbo-look" @click="look">Show What Will Be Written</AppButton>
        <AppButton :saving="saving.is('start')" :disabled="saving.active.value || !preview || preview.missing.length > 0" data-testid="qbo-start" @click="start">
          {{ state === "paused" ? "Resume" : "Start Writing" }}
        </AppButton>
      </div>
    </template>
  </section>
</template>
