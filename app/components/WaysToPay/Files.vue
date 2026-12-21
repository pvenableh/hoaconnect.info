<!-- CSV out and in (docs/spec-payment-options.md §6.6). Preview first, then import. -->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import type { PaymentSetup } from "#core/shared/payments/options";
import { dollars } from "#core/shared/payments/ways";

const props = defineProps<{ orgId: string; setup: PaymentSetup }>();
const saving = useSaving();

const from = ref(`${new Date().getFullYear()}-01-01`);
const to = ref(`${new Date().getFullYear()}-12-31`);
const download = (file: string) => `/api/org/money/export/${file}?${new URLSearchParams({ orgId: props.orgId, from: from.value, to: to.value })}`;

interface Preview {
  hash: string;
  records: "kept" | "payments";
  rows: Array<{ line: number; unit: string; day: string; amount: number; household: string | null }>;
  problems: Array<{ line: number; message: string }>;
}

const kind = ref<"balance" | "payment">(props.setup === "other_system" ? "balance" : "payment");
const text = ref("");
const preview = ref<Preview | null>(null);
watch(kind, () => (preview.value = null));

async function choose(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  preview.value = null;
  if (!file) return;
  if (file.size > 1024 * 1024) return void toast.error("The file is over 1 MB.");
  text.value = await file.text();
  await saving.run(async () => {
    try {
      preview.value = await $fetch<Preview>("/api/org/money/import/preview", { method: "POST", body: { orgId: props.orgId, kind: kind.value, text: text.value } });
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't read that file"));
    }
  });
}

async function bringIn() {
  const hash = preview.value?.hash;
  if (!hash) return;
  await saving.run(async () => {
    try {
      let offset: number | null = 0;
      let added = 0;
      let updated = 0;
      let problems: Preview["problems"] = [];
      while (offset !== null) {
        const res: { added: number; updated: number; problems: Preview["problems"]; next: number | null } = await $fetch("/api/org/money/import", {
          method: "POST",
          body: { orgId: props.orgId, kind: kind.value, text: text.value, hash, offset },
        });
        added += res.added;
        updated += res.updated;
        problems = res.problems;
        offset = res.next;
      }
      preview.value = { ...preview.value!, rows: [], problems };
      toast.success(`${added} added${updated ? `, ${updated} updated` : ""}`);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't import that file"));
    }
  });
}
</script>

<template>
  <section class="space-y-2" aria-labelledby="ways-files">
    <h2 id="ways-files" class="type-meta px-4">Files</h2>
    <div class="ios-card p-4 space-y-3">
      <p class="font-medium">Download</p>
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="space-y-1.5"><Label for="csvFrom">From</Label><DateInput id="csvFrom" v-model="from" /></div>
        <div class="space-y-1.5"><Label for="csvTo">To</Label><DateInput id="csvTo" v-model="to" /></div>
      </div>
      <div class="flex flex-wrap gap-2">
        <AppButton as="a" :href="download('invoices.zip')" variant="outline" size="sm" download>Invoices for QuickBooks</AppButton>
        <AppButton as="a" :href="download('payments.csv')" variant="outline" size="sm" download>Payments</AppButton>
      </div>
      <p class="type-meta">QuickBooks has no payments import. Use the payments file to type or match them.</p>
    </div>

    <div class="ios-card p-4 space-y-3" data-testid="ways-import">
      <p class="font-medium">Bring in a CSV file</p>
      <div v-if="setup === 'other_system'" class="flex gap-4 text-sm" role="radiogroup" aria-label="What the file holds">
        <label class="flex items-center gap-2"><input v-model="kind" type="radio" value="balance" name="csv-kind" />Balances</label>
        <label class="flex items-center gap-2"><input v-model="kind" type="radio" value="payment" name="csv-kind" />Payments</label>
      </div>
      <p class="type-meta">Columns for unit, amount and date. Up to 1,000 rows.</p>
      <input type="file" accept=".csv,text/csv" class="block text-sm" aria-label="CSV file" @change="choose" />
      <template v-if="preview">
        <ul v-if="preview.problems.length" role="alert" class="text-sm text-destructive space-y-1">
          <li v-for="(p, i) in preview.problems" :key="i">Line {{ p.line }}: {{ p.message }}</li>
        </ul>
        <ul v-if="preview.rows.length" class="text-sm space-y-1 max-h-64 overflow-y-auto">
          <li v-for="r in preview.rows" :key="r.line">Unit {{ r.unit }} · {{ r.household ?? "No owner" }} · {{ dollars(Math.round(r.amount * 100)) }} · {{ r.day }}</li>
        </ul>
        <AppButton v-if="preview.rows.length" type="button" size="sm" :saving="saving.active.value" saving-label="Importing…" @click="bringIn">
          {{ preview.records === "kept" ? "Import" : "Record Payments" }} ({{ preview.rows.length }})
        </AppButton>
      </template>
    </div>
  </section>
</template>
