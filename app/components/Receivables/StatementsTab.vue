<!--
  StatementsTab — the Statements tab (docs/spec-receivables.md §6, Decided 9):
  pick a unit or a household and a period, download the PDF. Built in the
  browser from GET receivables/statement (useStatementPdf); one table per fund
  when the account spans more than one.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, todayKey } from "./receivables";

const props = defineProps<{ orgId: string; orgName?: string | null }>();

const { households, units } = useReceivablesPeople(toRef(props, "orgId"));
const options = computed(() => [
  ...units.value.map((u) => ({ value: `unit:${u.value}`, label: u.label })),
  ...households.value.map((h) => ({ value: `member:${h.value}`, label: h.label })),
]);

const subject = ref("");
const from = ref(`${todayKey().slice(0, 4)}-01-01`);
const to = ref(todayKey());
const { download, busy } = useStatementPdf(toRef(props, "orgId"), computed(() => props.orgName));

const badRange = computed(() => !!from.value && !!to.value && from.value > to.value);

async function save() {
  if (!subject.value || badRange.value || busy.value) return;
  const [kind, ...rest] = subject.value.split(":");
  try {
    await download({ [kind === "unit" ? "unitId" : "memberId"]: rest.join(":"), from: from.value, to: to.value });
  } catch (e) {
    toast.error(errorOf(e));
  }
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="st-title" data-testid="statements-panel">
    <div class="space-y-1">
      <h2 id="st-title" class="type-card t-text">Account statement</h2>
      <p class="text-sm t-text-muted">What was charged, paid and is still owed for one unit or household, with credit shown on its own lines.</p>
      <p class="text-xs t-text-muted" data-testid="st-aging-note">
        Its closing balance can differ from Aging on the same day: Aging also counts charges not due yet and leaves held credit out, while the statement stops at its end date and takes credit off.
      </p>
    </div>
    <form class="space-y-4" novalidate @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="st-subject">Unit or household</Label>
        <AppCombobox id="st-subject" v-model="subject" :options="options" placeholder="Search by unit or name" class="w-full" data-testid="st-subject" />
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-1.5">
          <Label for="st-from">From</Label>
          <DateInput id="st-from" v-model="from" />
        </div>
        <div class="space-y-1.5">
          <Label for="st-to">To</Label>
          <DateInput id="st-to" v-model="to" :max="todayKey()" />
        </div>
      </div>
      <p v-if="badRange" class="text-sm text-destructive">The start is after the end.</p>
      <div class="flex justify-end">
        <AppButton type="submit" class="rounded-full" :disabled="!subject || badRange || busy" data-testid="st-download">
          <Icon v-if="busy" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          <Icon v-else name="lucide:file-down" class="w-4 h-4 mr-1.5" />
          Download PDF
        </AppButton>
      </div>
    </form>
  </section>
</template>
