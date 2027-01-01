<!--
  ConnectPaymentSheet — choose a past bank payment, say what it was for, and it
  counts toward the project's cost (docs/spec-project-story.md §4). This
  project's vendors come first. Part of a payment may be connected: one check
  often pays for two things.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { refDebounced } from "@vueuse/core";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { failureReason } from "#core/shared/failure-reason";
import { MAX_PAYMENT_LABEL, inCents, type PaymentChoice } from "#core/shared/projects/payments";
import { projectSteps, viewerDay } from "#core/shared/projects/steps";
import { dollars } from "./dollars";

const props = defineProps<{ open: boolean; project: ProjectRow; orgId: string }>();
const emit = defineEmits<{ "update:open": [open: boolean]; connected: [] }>();

const saving = useSaving();
const url = computed(() => `/api/org/projects/${props.project.id}/payments`);

const typed = ref("");
const search = refDebounced(typed, 250);
const answer = ref<{ choices: PaymentChoice[]; more: number } | null>(null);
const problem = ref("");
const picked = ref<PaymentChoice | null>(null);
const form = reactive({ label: "", amount: "" as string | number, step: "" });

/** The last search asked for: a slower, older answer is dropped. */
let asked = 0;
async function load() {
  const mine = ++asked;
  problem.value = "";
  try {
    const got = await $fetch<{ choices: PaymentChoice[]; more: number }>(url.value, { query: { orgId: props.orgId, q: search.value } });
    if (mine === asked) answer.value = got;
  } catch (e) {
    if (mine === asked) problem.value = failureReason(e, "The payments didn't load. Close this and try again.");
  }
}
watch(() => props.open, (open) => {
  if (!open) return;
  typed.value = "";
  picked.value = null;
  answer.value = null;
  void load();
});
watch(search, () => props.open && void load());

const steps = computed(() => projectSteps((props.project.events ?? []) as any[], viewerDay()));
/** What this project's payments were already called, offered again so they add up together. */
const used = computed(() => [...new Set((props.project.payments ?? []).map((p) => p.label))]);

function pick(c: PaymentChoice) {
  picked.value = c;
  // The step on the day it was paid, when there is just one.
  const same = steps.value.filter((s) => s.start === c.date);
  Object.assign(form, { label: "", amount: c.left.toFixed(2), step: same.length === 1 ? same[0]!.id : "" });
}

const wrong = computed(() => {
  const cents = inCents(form.amount);
  if (!picked.value) return "";
  if (cents <= 0) return "Enter an amount above zero.";
  return cents > inCents(picked.value.left) ? `Only ${dollars(picked.value.left)} of this payment is left.` : "";
});

async function connect() {
  const c = picked.value;
  if (!c || !form.label.trim() || wrong.value) return;
  await saving.run("connect", async () => {
    try {
      await $fetch(url.value, { method: "POST", body: { orgId: props.orgId, rowId: c.rowId, label: form.label, amount: Number(form.amount), stepId: form.step || null } });
    } catch (e) {
      toast.error(failureReason(e, "Couldn't connect that. Try again."));
      return;
    }
    toast.success("Payment connected");
    emit("connected");
    const left = (inCents(c.left) - inCents(form.amount)) / 100;
    // Something is left of it: stay on it, ready for what the rest was for.
    if (left > 0) pick({ ...c, left });
    else emit("update:open", false);
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Connect a Payment" @update:open="emit('update:open', $event)">
    <div :ref="saving.root">
      <!-- The height holds as a search narrows the list, so a row does not move from under the pointer. -->
      <div v-if="!picked" class="min-h-[24rem] space-y-3">
        <p class="text-sm t-text-muted">Past bank payments. Connecting one changes nothing in Past Years.</p>
        <AppInput v-model="typed" type="search" placeholder="Search by name, date or amount" aria-label="Search payments" />
        <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>
        <div v-else-if="!answer" class="flex justify-center py-8"><div class="spinner-ios" /></div>
        <p v-else-if="!answer.choices.length" class="py-4 text-sm t-text-muted">{{ search ? "No payment matches that." : "No past payments are left to connect." }}</p>
        <ul v-else class="divide-y divide-[var(--theme-border-light)]">
          <li v-for="c in answer.choices" :key="c.rowId">
            <!-- allow-raw-button: the whole row chooses the payment -->
            <!-- allow-shape: a list row; the corners only show in its focus ring -->
            <button type="button" class="flex w-full items-center gap-3 rounded py-2.5 text-left t-focus-ring" data-testid="payment-choice" @click="pick(c)">
              <span class="min-w-0 flex-1">
                <span class="block text-sm t-text line-clamp-2 break-words">{{ c.vendor || c.name }}</span>
                <span class="block truncate text-xs t-text-muted">{{ formatCalendarDay(c.date) }}<template v-if="c.vendor"> · {{ c.name }}</template></span>
              </span>
              <span class="shrink-0 text-right text-sm tabular-nums t-text">
                {{ dollars(c.left) }}
                <span v-if="c.left < c.total" class="block text-xs t-text-muted">left of {{ dollars(c.total) }}</span>
              </span>
            </button>
          </li>
        </ul>
        <p v-if="answer?.more" class="text-xs t-text-muted">{{ answer.more }} more. Search to find one.</p>
      </div>

      <form v-else class="space-y-4" @submit.prevent="connect">
        <p class="text-sm t-text-secondary">{{ picked.vendor || picked.name }}, {{ formatCalendarDay(picked.date) }}, {{ dollars(picked.total) }}</p>
        <div>
          <label for="payment-label" class="mb-1 block text-sm font-medium t-text-secondary">What was it for?</label>
          <AppInput id="payment-label" v-model="form.label" list="payment-labels" required :maxlength="MAX_PAYMENT_LABEL" placeholder="e.g. Roof contract" />
          <datalist id="payment-labels"><option v-for="l in used" :key="l" :value="l" /></datalist>
        </div>
        <div>
          <label for="payment-amount" class="mb-1 block text-sm font-medium t-text-secondary">Amount for this project</label>
          <AppInput id="payment-amount" v-model="form.amount" type="number" inputmode="decimal" min="0.01" step="0.01" />
          <p class="mt-1 text-xs" :class="wrong ? 'text-destructive' : 't-text-muted'">{{ wrong || "Lower this if only part of the payment was for it." }}</p>
        </div>
        <div v-if="steps.length">
          <label for="payment-step" class="mb-1 block text-sm font-medium t-text-secondary">Step (optional)</label>
          <select id="payment-step" v-model="form.step" class="t-input w-full rounded-xl px-3 py-2">
            <option value="">None</option>
            <option v-for="s in steps" :key="s.id" :value="s.id">{{ s.dates ? `${s.dates}: ` : "" }}{{ s.title }}</option>
          </select>
        </div>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" size="sm" @click="picked = null">Back</AppButton>
          <AppButton type="submit" size="sm" :saving="saving.is('connect')" :disabled="!form.label.trim() || !!wrong">Connect</AppButton>
        </div>
      </form>
    </div>
  </AppBottomSheet>
</template>
