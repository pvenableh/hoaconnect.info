<!--
  PaymentRemindSheet — remind households that owe (docs/plan-ux-rollout.md
  W10.1, 2.9 "Money"). A medium sheet: who it reaches (the count, and their
  names with what each owes), who it leaves out and why, and Send, which asks
  a confirm that names the household count before anything goes out. Never on
  a swipe.

  It sends through POST /api/org/payments/remind (docs/plan-payments-easy.md
  4.3), the automatic dues reminder's email and rules: the server decides who
  each household's reminder reaches and leaves out a charge with a bank
  payment on its way, a household reminded today, or one with no app account.
  The sheet asks it first with `dryRun` (nothing sent) so the confirm's count
  is the server's. Nothing about money is written.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars, householdWords, remindConfirm, type Household } from "#core/shared/money/who-paid";

const props = defineProps<{
  orgId: string | null;
  households: readonly Household[];
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const { confirm } = useConfirm();

interface Outcome {
  memberId: string | null;
  chargeIds: string[];
  outcome: "sent" | "skipped" | "failed";
  reason?: string;
  reasonText?: string;
  recipients: number;
}
interface RemindResult {
  sent: number;
  skipped: number;
  failed: number;
  households: Outcome[];
}

const chargeIds = computed(() => [...new Set(props.households.flatMap((h) => h.chargeIds))]);
const preview = ref<RemindResult | null>(null);
const loading = ref(false);
const busy = ref(false);
const problem = ref<string | null>(null);

const ask = (dryRun: boolean) =>
  $fetch<RemindResult>("/api/org/payments/remind", {
    method: "POST",
    body: { orgId: props.orgId, chargeIds: chargeIds.value, dryRun },
  });

/** The server's outcome for a household: the one naming any of its charges. */
const outcomeOf = (h: Household) => preview.value?.households.find((o) => o.chargeIds.some((id) => h.chargeIds.includes(id))) ?? null;
const reachable = computed(() => props.households.filter((h) => outcomeOf(h)?.outcome === "sent"));
const leftOut = computed(() =>
  props.households
    .map((h) => ({ h, why: outcomeOf(h)?.reasonText }))
    .filter((x): x is { h: Household; why: string } => !!x.why && outcomeOf(x.h)?.outcome === "skipped"),
);
const count = computed(() => reachable.value.length);
/** No count until the server has answered; "No one to remind" when it reaches nobody. */
const title = computed(() => {
  if (loading.value || !preview.value) return "Remind";
  if (!count.value) return "No one to remind";
  return count.value === 1 ? "Remind 1 household" : `Remind ${count.value} households`;
});

async function loadPreview() {
  if (!props.orgId || !chargeIds.value.length) return;
  loading.value = true;
  try {
    preview.value = await ask(true);
  } catch (e: any) {
    preview.value = null;
    problem.value = e?.data?.message || "Couldn't check who this reaches";
  } finally {
    loading.value = false;
  }
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    preview.value = null;
    problem.value = null;
    void loadPreview();
  },
  { immediate: true },
);

async function send() {
  if (busy.value || loading.value || !props.orgId) return;
  if (!count.value) return void (problem.value = "None of these households can be reminded now");
  problem.value = null;
  const n = count.value;
  if (!(await confirm(remindConfirm(n)))) return;
  busy.value = true;
  try {
    const res = await ask(false);
    if (!res.sent) throw new Error(res.failed ? "The reminder didn't send" : "No one was reminded");
    toast.success(`Reminder sent to ${householdWords(res.sent)}${res.skipped ? ` · ${res.skipped} left out` : ""}`);
    open.value = false;
    emit("sent", res.sent);
  } catch (error: any) {
    toast.error(error?.data?.message || error?.message || "The reminder didn't send");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="title" :detents="['medium', 'large']">
    <form class="space-y-4" novalidate data-testid="remind-sheet" @submit.prevent="send">
      <p v-if="loading" class="type-meta t-text-muted" data-testid="remind-loading">Checking who this reaches…</p>
      <AppGroupedList v-else as="ul" aria-label="Who it reaches" data-testid="remind-to">
        <li v-for="h in reachable" :key="h.key">
          <AppGroupedRow :title="h.name" :meta="h.unit || undefined" :trailing="dollars(h.owed)" />
        </li>
      </AppGroupedList>
      <div v-if="leftOut.length" class="space-y-1" data-testid="remind-unreachable">
        <p class="type-meta t-text-muted">{{ householdWords(leftOut.length) }} won't get it:</p>
        <ul class="type-meta t-text-muted">
          <li v-for="x in leftOut" :key="x.h.key">{{ x.h.name }}: {{ x.why }}</li>
        </ul>
      </div>

      <p class="type-meta t-text-muted">
        Each household gets the dues reminder by email and in the app: what they owe, when it was due, and a Pay button. The
        people on the household's account get it, as with the automatic reminders.
      </p>

      <p v-if="problem" role="alert" class="text-sm text-destructive" data-testid="remind-problem">{{ problem }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" class="rounded-md" :disabled="busy || loading || !count" data-testid="remind-send">
          <Icon v-if="busy" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Send Reminder
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
