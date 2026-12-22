<!--
  SetupWizard — the three questions that pick a community's setup (spec §6.2):
  who keeps the books, who sends the bills, how members pay today. The result is
  drawn as books, bills and money before anything is written.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import { METHOD_NAMES, PAY_METHODS, SETUP_NAMES, presetFor, setupFromAnswers, type PayMethodKey, type SetupAnswers } from "#core/shared/payments/options";

const props = defineProps<{ open: boolean; orgId: string }>();
const emit = defineEmits<{ "update:open": [open: boolean]; saved: [] }>();

const saving = useSaving();
const qbOn = useQuickbooksPush();
const books = ref<SetupAnswers["books"] | "">("");
const bills = ref<SetupAnswers["bills"] | "">("");
const paysToday = ref<PayMethodKey[]>([]);
watch(
  () => props.open,
  (open) => {
    if (open) [books.value, bills.value, paysToday.value] = ["", "", []];
  },
);

const answers = computed<SetupAnswers | null>(() => {
  if (!books.value) return null;
  // Only QuickBooks leaves the bills open: our books bill here, another system's bill there.
  const b = books.value === "quickbooks" ? bills.value : books.value;
  return b ? { books: books.value, bills: b, paysToday: paysToday.value } : null;
});
const setup = computed(() => (answers.value ? setupFromAnswers(answers.value) : null));
const methods = computed(() => (setup.value ? PAY_METHODS.filter((k) => presetFor(setup.value!, paysToday.value).methods[k]) : []));
const boxes = computed(() => {
  const s = setup.value;
  if (!s) return [];
  const qb = s.startsWith("quickbooks");
  return [
    { title: "Books", who: s === "other_system" ? "Their system" : qb ? "QuickBooks" : "HOA Connect" },
    { title: "Bills", who: s === "other_system" ? "Their system" : s === "quickbooks_bookkeeper_bills" ? "Your bookkeeper" : "HOA Connect" },
    { title: "Money", who: s === "other_system" ? "Their payment site" : "Your bank account" },
  ];
});
const ALL_PAY_CHOICES: PayMethodKey[] = ["zelle", "check", "bill_pay", "online", "quickbooks_link", "external"];
const PAY_CHOICES = ALL_PAY_CHOICES.filter((k) => qbOn || k !== "quickbooks_link");
// Frozen QuickBooks: only "HOA Connect keeps the books" and "Another system keeps the books" without the flag.
const bookChoices = [
  ["hoa_connect", qbOn ? "HOA Connect" : "HOA Connect keeps the books"],
  ...(qbOn ? [["quickbooks", "QuickBooks"]] : []),
  ["other", qbOn ? "Another system" : "Another system keeps the books"],
];

async function save() {
  if (!answers.value) return;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/money/setup", { method: "POST", body: { orgId: props.orgId, answers: answers.value } });
      emit("saved");
      emit("update:open", false);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't save the setup"));
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Set Up Payments" size="md" @update:open="(v: boolean) => emit('update:open', v)">
    <form :ref="saving.root" class="space-y-5" data-testid="setup-wizard" @submit.prevent="save">
      <fieldset class="space-y-2">
        <legend class="font-medium">Who keeps the books?</legend>
        <label v-for="o in bookChoices" :key="o[0]" class="flex items-center gap-2 text-sm">
          <input v-model="books" type="radio" name="books" :value="o[0]" />{{ o[1] }}
        </label>
        <p v-if="qbOn && books === 'quickbooks'" class="type-meta" data-testid="wizard-qb-note">
          Each association needs its own QuickBooks company, owned by the association. Your bookkeeper is invited to it. If your books are inside a shared company, choose Another system for now. Connect QuickBooks next, under Setup › QuickBooks.
        </p>
      </fieldset>

      <fieldset v-if="qbOn && books === 'quickbooks'" class="space-y-2">
        <legend class="font-medium">Who sends the bills?</legend>
        <label v-for="o in [['hoa_connect', 'HOA Connect'], ['bookkeeper', 'Our bookkeeper'], ['other', 'Another system']]" :key="o[0]" class="flex items-center gap-2 text-sm">
          <input v-model="bills" type="radio" name="bills" :value="o[0]" />{{ o[1] }}
        </label>
      </fieldset>

      <fieldset class="space-y-2">
        <legend class="font-medium">How do members pay today?</legend>
        <label v-for="k in PAY_CHOICES" :key="k" class="flex items-center gap-2 text-sm">
          <input v-model="paysToday" type="checkbox" :value="k" />{{ METHOD_NAMES[k] }}
        </label>
      </fieldset>

      <div v-if="setup" class="space-y-3" data-testid="wizard-result">
        <p class="font-medium">{{ SETUP_NAMES[setup] }}</p>
        <ol class="flex items-stretch gap-2 text-center">
          <template v-for="(b, i) in boxes" :key="b.title">
            <li v-if="i" aria-hidden="true" class="self-center t-text-muted">→</li>
            <!-- allow-nested-box: each box is one part of the drawing -->
            <li class="flex-1 rounded-lg border p-2"><p class="type-meta">{{ b.title }}</p><p class="text-sm font-medium">{{ b.who }}</p></li>
          </template>
        </ol>
        <p class="text-sm">Switched on: {{ methods.map((k) => METHOD_NAMES[k]).join(", ") }}.</p>
        <p class="type-meta">{{ setup === "other_system" ? "Next, add the link to their payment site." : "Next, fill in where members send money." }}</p>
      </div>

      <AppButton type="submit" :disabled="!answers" :saving="saving.active.value" saving-label="Saving…">Use This Setup</AppButton>
    </form>
  </AppBottomSheet>
</template>
