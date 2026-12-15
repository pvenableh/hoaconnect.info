<!--
  PaymentRemindSheet — Send Reminder Now (docs/spec-payments-desk.md §5.4). A
  medium sheet: who it reaches with what each owes (the server's numbers), who
  it leaves out and why, an optional note, and Send, which asks a confirm that
  names the household count before anything goes out. Never on a swipe.

  It sends through POST /api/org/money/reminders: the server decides who each
  household's reminder reaches, and leaves out a charge with a bank payment on
  its way, a home whose paid-ahead credit is waiting, a household reminded
  today, or one with no app account. The sheet asks it first with `dryRun`
  (nothing sent) so the confirm's count is the server's.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars, householdWords, remindConfirm } from "#core/shared/money/who-paid";
import type { DeskHousehold } from "#core/shared/money/desk";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  orgId: string | null;
  households: readonly DeskHousehold[];
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const { confirm } = useConfirm();

interface Outcome {
  memberId: string | null;
  outcome: "sent" | "skipped" | "failed";
  reasonText?: string;
  owedCents: number;
}
interface RemindResult {
  sent: number;
  failed: number;
  households: Outcome[];
}

const memberIds = computed(() => [...new Set(props.households.map((h) => h.memberId).filter((id): id is string => !!id))]);
const preview = ref<RemindResult | null>(null);
const loading = ref(false);
const saving = useSaving();
const problem = ref<string | null>(null);
const note = ref("");

const ask = (dryRun: boolean) =>
  $fetch<RemindResult>("/api/org/money/reminders", {
    method: "POST",
    body: { orgId: props.orgId, memberIds: memberIds.value, dryRun, ...(note.value.trim() ? { note: note.value.trim() } : {}) },
  });

/** The server's outcome for a household. */
const outcomeOf = (h: DeskHousehold) => preview.value?.households.find((o) => !!h.memberId && o.memberId === h.memberId) ?? null;
const reachable = computed(() => props.households.filter((h) => outcomeOf(h)?.outcome === "sent"));
const leftOut = computed(() =>
  props.households
    .map((h) => ({ h, why: outcomeOf(h)?.reasonText }))
    .filter((x): x is { h: DeskHousehold; why: string } => !!x.why && outcomeOf(x.h)?.outcome === "skipped"),
);
const count = computed(() => reachable.value.length);
/** No count until the server has answered; "No one to remind" when it reaches nobody. */
const title = computed(() => {
  if (loading.value || !preview.value) return "Remind";
  if (!count.value) return "No one to remind";
  return count.value === 1 ? "Remind 1 household" : `Remind ${count.value} households`;
});

async function loadPreview() {
  if (!props.orgId || !memberIds.value.length) return;
  loading.value = true;
  try {
    preview.value = await ask(true);
  } catch (e: any) {
    preview.value = null;
    problem.value = failureReason(e, "Couldn't check who this reaches");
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
    note.value = "";
    void loadPreview();
  },
  { immediate: true },
);

async function send() {
  if (saving.active.value || loading.value || !props.orgId) return;
  if (!count.value) return void (problem.value = "None of these households can be reminded now");
  problem.value = null;
  const n = count.value;
  if (!(await confirm(remindConfirm(n)))) return;
  await saving.run(async () => {
    try {
      const res = await ask(false);
      if (!res.sent) throw new Error(res.failed ? "The reminder didn't send" : "No one was reminded");
      const left = props.households.length - res.sent;
      toast.success(`Reminder sent to ${householdWords(res.sent)}${left > 0 ? ` · ${left} left out` : ""}`);
      open.value = false;
      emit("sent", res.sent);
    } catch (error: any) {
      toast.error(failureReason(error, "The reminder didn't send"));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="title" :detents="['medium', 'large']">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="remind-sheet" @submit.prevent="send">
      <p v-if="loading" class="type-meta t-text-muted" data-testid="remind-loading">Checking who this reaches…</p>
      <AppGroupedList v-else as="ul" aria-label="Who it reaches" data-testid="remind-to">
        <li v-for="h in reachable" :key="h.key">
          <AppGroupedRow :title="h.name" :meta="h.unitLabels.join(', ') || undefined" :trailing="dollars((outcomeOf(h)?.owedCents ?? h.owedCents) / 100)" />
        </li>
      </AppGroupedList>
      <div v-if="leftOut.length" class="space-y-1" data-testid="remind-unreachable">
        <p class="type-meta t-text-muted">{{ householdWords(leftOut.length) }} won't get it:</p>
        <ul class="type-meta t-text-muted">
          <li v-for="x in leftOut" :key="x.h.key">{{ x.h.name }}: {{ x.why }}</li>
        </ul>
      </div>

      <div class="space-y-1.5">
        <Label for="remind-note" class="type-label t-text-muted">Add a note (optional)</Label>
        <AppTextarea id="remind-note" v-model="note" rows="2" maxlength="500" data-testid="remind-note" />
      </div>

      <p class="type-meta t-text-muted">
        Each household gets the dues reminder by email and in the app: what they owe, when it was due, and a Pay button. The
        people on the household's account get it, as with the automatic reminders.
      </p>

      <p v-if="problem" role="alert" class="text-sm text-destructive" data-testid="remind-problem">{{ problem }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="loading || !count" data-testid="remind-send">
          Send Reminder
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
