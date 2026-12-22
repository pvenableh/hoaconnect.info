<!--
  Changing setup (docs/spec-payment-options.md §6.5): new setup, start date,
  balances, what changes. Saving ahead prepares it; a person applies it on or
  after the start date.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import { SETUP_NAMES, type PaymentSetup } from "#core/shared/payments/options";
import { dollars } from "#core/shared/payments/ways";
import type { SetupChangePlan } from "#core/shared/payments/change-setup";

const props = defineProps<{ open: boolean; orgId: string; current: PaymentSetup; next: { to: PaymentSetup; start: string } | null }>();
const emit = defineEmits<{ "update:open": [boolean]; saved: [] }>();
const saving = useSaving();

const today = () => new Date().toISOString().slice(0, 10);
const step = ref(1);
const to = ref<PaymentSetup | null>(null);
const start = ref(today());
const plan = ref<SetupChangePlan | null>(null);
/** Confirmed figures in dollars, by row key. */
const figures = ref<Record<string, string>>({});
/** One change per opening, so a retry finishes it instead of doing it twice. */
const changeId = ref("");

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    step.value = 1;
    to.value = props.next?.to ?? null;
    start.value = props.next?.start ?? today();
    plan.value = null;
    changeId.value = crypto.randomUUID();
  },
);

const qbOn = useQuickbooksPush();
const choices = computed(() =>
  (Object.keys(SETUP_NAMES) as PaymentSetup[]).filter((s) => s !== props.current && (qbOn || !s.startsWith("quickbooks"))),
);
const tooEarly = computed(() => start.value > today());

async function loadPlan() {
  await saving.run(async () => {
    try {
      const res = await $fetch<SetupChangePlan>("/api/org/money/setup/change", { query: { orgId: props.orgId, to: to.value, start: start.value } });
      plan.value = res;
      figures.value = Object.fromEntries(res.rows.map((r) => [r.key, (r.confirmedCents / 100).toFixed(2)]));
      step.value = 3;
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't read the balances"));
    }
  });
}

const differences = computed(() =>
  (plan.value?.rows ?? []).flatMap((r) => {
    const d = Math.round(Number(figures.value[r.key] ?? 0) * 100) - r.oursCents;
    return d ? [{ label: r.label, cents: d }] : [];
  }),
);

async function finish() {
  await saving.run(async () => {
    try {
      if (tooEarly.value) {
        await $fetch("/api/org/money/setup/next", { method: "PUT", body: { orgId: props.orgId, to: to.value, start: start.value } });
        toast.success("Prepared. Apply it on or after the start date.");
      } else {
        const confirmed = Object.fromEntries(Object.entries(figures.value).map(([k, v]) => [k, Number(v) || 0]));
        const res = await $fetch<{ waiting?: unknown[] }>("/api/org/money/setup/change", {
          method: "POST",
          body: { orgId: props.orgId, to: to.value, start: start.value, changeId: changeId.value, confirmed },
        });
        toast.success(res.waiting?.length ? "Changed. The credits wait for the board." : "Changed");
      }
      emit("saved");
      emit("update:open", false);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't change the setup"));
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Change Setup" :description="`Step ${step} of 4`" size="md" @update:open="(v: boolean) => emit('update:open', v)">
    <div class="space-y-4" data-testid="change-setup">
      <fieldset v-if="step === 1" class="space-y-2">
        <legend class="font-medium">New setup</legend>
        <label v-for="s in choices" :key="s" class="flex items-center gap-3 text-sm"><input v-model="to" type="radio" name="setup" :value="s" />{{ SETUP_NAMES[s] }}</label>
      </fieldset>

      <div v-else-if="step === 2" class="space-y-1.5">
        <Label for="changeStart">Start date</Label>
        <DateInput id="changeStart" v-model="start" />
        <p class="type-meta">Nothing dated before this day is rewritten.</p>
      </div>

      <div v-else-if="step === 3 && plan" class="space-y-2">
        <p class="type-meta">What each home owes on the start date. Only a difference from our books is written.</p>
        <ul class="space-y-2">
          <li v-for="r in plan.rows" :key="r.key" class="flex items-center justify-between gap-3 text-sm">
            <span><span class="font-medium">{{ r.label }}</span> {{ r.name }}<span class="block type-meta">Our books: {{ dollars(r.oursCents) }}</span></span>
            <AppInput v-model="figures[r.key]" type="number" step="0.01" class="w-28" :aria-label="`Balance for ${r.label}`" />
          </li>
        </ul>
      </div>

      <div v-else-if="plan" class="space-y-3 text-sm">
        <ul class="list-disc pl-5 space-y-1"><li v-for="c in plan.changes" :key="c">{{ c }}</li></ul>
        <ul v-if="differences.length" class="space-y-1">
          <li v-for="d in differences" :key="d.label">{{ d.label }}: {{ d.cents > 0 ? `a ${dollars(d.cents)} balance brought forward` : `a ${dollars(-d.cents)} credit for the board to approve` }}</li>
        </ul>
        <p v-else class="type-meta">No balances change.</p>
        <p v-for="b in plan.blockers" :key="b.code" role="alert" class="text-destructive">{{ b.message }}</p>
        <p v-if="tooEarly" class="type-meta">This is saved and applied on or after the start date.</p>
      </div>

      <div class="flex gap-2">
        <AppButton v-if="step > 1" type="button" variant="outline" @click="step -= 1">Back</AppButton>
        <AppButton v-if="step === 1" type="button" :disabled="!to" @click="step = 2">Continue</AppButton>
        <AppButton v-else-if="step === 2" type="button" :disabled="!start" :saving="saving.active.value" saving-label="Reading…" @click="loadPlan">Continue</AppButton>
        <AppButton v-else-if="step === 3" type="button" @click="step = 4">Continue</AppButton>
        <AppButton v-else type="button" :disabled="!!plan?.blockers.length" :saving="saving.active.value" saving-label="Saving…" @click="finish">
          {{ tooEarly ? "Save for Later" : "Change Setup" }}
        </AppButton>
      </div>
    </div>
  </AppBottomSheet>
</template>
