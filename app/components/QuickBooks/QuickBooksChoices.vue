<!--
  QuickBooksChoices — "Who does what" (docs/spec-quickbooks-push.md §7.1, §8):
  who sends bills and who records Zelle, checks and cash, beside a drawing of
  where each kind of record is made and where it is copied to.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf } from "./quickbooks";

const props = defineProps<{ orgId: string; bills: "app" | "quickbooks"; records: "app" | "bookkeeper"; canChoose: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const billsBy = ref(props.bills);
const recordsBy = ref(props.records);
watch(() => props.bills, (v) => (billsBy.value = v));
watch(() => props.records, (v) => (recordsBy.value = v));
const dirty = computed(() => billsBy.value !== props.bills || recordsBy.value !== props.records);

const APP = "HOA Connect";
const QB = "QuickBooks";
const lines = computed(() => [
  { what: "Bills", from: billsBy.value === "app" ? APP : QB, to: billsBy.value === "app" ? QB : APP },
  { what: "Online payments", from: APP, to: QB },
  { what: "Other payments", from: recordsBy.value === "app" ? APP : QB, to: recordsBy.value === "app" ? QB : APP },
]);

const saving = useSaving();
async function save() {
  await saving.run(async () => {
    try {
      await $fetch("/api/org/quickbooks/choices", { method: "POST", body: { orgId: props.orgId, bills: billsBy.value, records: recordsBy.value } });
      toast.success("Saved. Only new records follow this.");
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" data-testid="qbo-choices" aria-labelledby="qbo-choices-title">
    <h3 id="qbo-choices-title" class="type-card t-text">Who does what</h3>
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="space-y-4">
        <fieldset class="space-y-2" :disabled="!canChoose">
          <legend class="text-sm font-medium">Who sends bills?</legend>
          <label class="flex items-center gap-2 text-sm"><input v-model="billsBy" type="radio" name="qbo-bills" value="app" />HOA Connect</label>
          <label class="flex items-center gap-2 text-sm"><input v-model="billsBy" type="radio" name="qbo-bills" value="quickbooks" />Our bookkeeper, in QuickBooks</label>
        </fieldset>
        <fieldset class="space-y-2" :disabled="!canChoose">
          <legend class="text-sm font-medium">Who records Zelle, checks and cash?</legend>
          <label class="flex items-center gap-2 text-sm"><input v-model="recordsBy" type="radio" name="qbo-records" value="app" />HOA Connect</label>
          <label class="flex items-center gap-2 text-sm"><input v-model="recordsBy" type="radio" name="qbo-records" value="bookkeeper" />Our bookkeeper, in QuickBooks</label>
        </fieldset>
        <GuideHint id="qb-recorder" />
      </div>
      <ul class="space-y-2 self-center" data-testid="qbo-drawing">
        <li v-for="l in lines" :key="l.what">
          <p class="type-meta">{{ l.what }}</p>
          <p class="text-sm font-medium">{{ l.from }} <span aria-hidden="true">→</span><span class="sr-only">, copied to</span> {{ l.to }}</p>
        </li>
      </ul>
    </div>
    <AppButton v-if="canChoose" :saving="saving.is()" :disabled="!dirty" data-testid="qbo-choices-save" @click="save">Save</AppButton>
  </section>
</template>
