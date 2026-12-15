<!--
  ReferenceSheet — Load Earlier Records (package PB.7a, plan §2.7 "History
  with no bank statements"): a ledger from the old system (PayHOA's export, a
  spreadsheet), one row per home, date, description, charged, paid. The
  server checks it first (`dryRun`) and names what stops it; then all or
  nothing. It shows to owners once the year is shared, and feeds nothing
  else. Desk only on a phone, as the column work is ("Open on a computer").
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsMoney, errorOf } from "~/components/Bank/bank";

interface LoadAnswer {
  ready: boolean;
  rows: number;
  homes: number;
  years: number[];
  charged: number;
  paid: number;
  unmatched: string[];
  problems: Array<{ line: number; problem: string }>;
  yearProblems: string[];
  importKey?: string;
}

const props = defineProps<{ open: boolean; orgId: string; phone: boolean }>();
const emit = defineEmits<{ close: []; loaded: [number[]] }>();

const text = ref("");
const checked = ref<LoadAnswer | null>(null);
const error = ref("");
const saving = useSaving();
watch(() => props.open, (v) => {
  if (!v) return;
  text.value = "";
  checked.value = null;
  error.value = "";
});
watch(text, () => (checked.value = null));

async function readFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (file) text.value = await file.text();
}

async function send(dryRun: boolean) {
  if (!text.value.trim()) return;
  // The check freezes the text too: what is loaded next is what was checked.
  await saving.run(dryRun ? "check" : "load", async () => {
    error.value = "";
    try {
      const a = await $fetch<LoadAnswer>("/api/org/past-books/reference", { method: "POST", body: { orgId: props.orgId, text: text.value, dryRun } });
      if (dryRun) checked.value = a;
      else {
        toast.success(`${a.rows.toLocaleString("en-US")} earlier records loaded for ${a.years.join(", ")}`);
        emit("loaded", a.years);
        emit("close");
      }
    } catch (e) {
      error.value = errorOf(e);
    }
  });
}
</script>

<template>
  <AppBottomSheet
    :open="open"
    title="Load Earlier Records"
    description="From your old system: home, date, description, charged, paid. Owners see them once you share the year. Nothing else reads them."
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <p v-if="phone" class="text-sm t-text-muted">Open on a computer to load earlier records.</p>
    <div v-else :ref="saving.root" class="space-y-3" data-testid="reference-sheet">
      <div class="space-y-1">
        <label for="py-ref" class="type-label t-text">Paste the ledger, one row per line</label>
        <AppTextarea id="py-ref" v-model="text" rows="10" class="font-mono" placeholder="Unit, Date, Description, Charged, Paid&#10;4B, 01/01/2026, Dues, 400.00," />
      </div>
      <div class="space-y-1">
        <label for="py-ref-file" class="type-label t-text">Or choose a CSV file</label>
        <input id="py-ref-file" type="file" accept=".csv,.tsv,.txt" class="text-sm" @change="readFile">
      </div>
      <div v-if="checked" class="text-sm space-y-1" aria-live="polite" data-testid="reference-check">
        <p class="t-text">
          {{ checked.rows.toLocaleString("en-US") }} rows for {{ checked.homes }} homes<template v-if="checked.years.length"> in {{ checked.years.join(", ") }}</template>:
          {{ centsMoney(Math.round(checked.charged * 100)) }} charged, {{ centsMoney(Math.round(checked.paid * 100)) }} paid.
        </p>
        <p v-if="checked.unmatched.length" class="text-destructive">No home matches {{ checked.unmatched.slice(0, 8).join(", ") }}<template v-if="checked.unmatched.length > 8"> and {{ checked.unmatched.length - 8 }} more</template>.</p>
        <p v-for="y in checked.yearProblems" :key="y" class="text-destructive">{{ y }}</p>
        <p v-for="p in checked.problems.slice(0, 5)" :key="p.line" class="text-destructive">Line {{ p.line }}: {{ p.problem }}</p>
      </div>
      <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
    </div>
    <template v-if="!phone" #footer>
      <div class="flex justify-end gap-2">
        <AppButton variant="ghost" @click="emit('close')">Cancel</AppButton>
        <AppButton v-if="!checked?.ready" :saving="saving.is('check')" saving-label="Checking…" :disabled="!text.trim()" data-testid="reference-check-button" @click="send(true)">Check</AppButton>
        <AppButton v-else :saving="saving.is('load')" saving-label="Loading…" data-testid="reference-load" @click="send(false)">Load Records</AppButton>
      </div>
    </template>
  </AppBottomSheet>
</template>
