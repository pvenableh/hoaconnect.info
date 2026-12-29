<!--
  OpeningSetup — start the books on a start date (package 4.11,
  docs/spec-payments-desk.md §21.2, D-70, D-71, D-74). The desk's sheet: the
  start date (the first of a month; the fiscal year's first day suggested), one
  line per bank account from the statement for the day before (ending balance,
  less checks not yet cleared, plus deposits not yet credited), the statement
  attached, then each fund's opening cash as far as the board can say today.
  Whatever is left is the line, "Opening balance under review", and it updates
  as the figures are typed. Save keeps a draft; Open the Books saves, then opens
  (no approval: the figures are the bank's). Open the Books is off until a
  statement is attached. The server answers the same `openingPlan`.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dayBefore, lineCash, negativeLineWords } from "#core/shared/money/opening";
import { centsUsd, errorText, fileUrl, longDay, toCents, toField, uploadOpeningFile, type OpeningAnswer } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer }>();
const emit = defineEmits<{ opened: []; saved: [] }>();

interface LineForm { bankAccountId: string; label: string; mask: string; ending: string; uncleared: string; inTransit: string }
const startDate = ref(props.record.startDate ?? props.record.suggestedStart);
const lines = ref<LineForm[]>(
  props.record.statementLines.length
    ? props.record.statementLines.map((l) => ({
        bankAccountId: l.bankAccountId ?? "",
        label: l.label,
        mask: l.mask ?? "",
        ending: toField(l.endingCents),
        uncleared: l.unclearedCents ? toField(l.unclearedCents) : "",
        inTransit: l.inTransitCents ? toField(l.inTransitCents) : "",
      }))
    : props.record.bankAccounts.length
      ? props.record.bankAccounts.map((a) => ({ bankAccountId: a.id, label: a.name, mask: a.mask ?? "", ending: "", uncleared: "", inTransit: "" }))
      : [{ bankAccountId: "", label: "", mask: "", ending: "", uncleared: "", inTransit: "" }],
);
const activeFunds = computed(() => props.record.funds.filter((f) => f.status === "active"));
const fundFigures = ref<Record<string, string>>(Object.fromEntries(props.record.funds.map((f) => [f.id, f.enteredCents ? toField(f.enteredCents) : ""])));
const files = ref(props.record.files.map((f) => f.id));
// Each statement by the name it was sent with (the record's labels; a new upload, its own file name).
const fileNames = ref<Record<string, string>>(Object.fromEntries(props.record.files.map((f) => [f.id, f.label])));
const note = ref(props.record.note ?? "");
const saving = useSaving();
const error = ref("");
const refusals = ref(props.record.plan?.refusals ?? []);

const parsedLines = computed(() =>
  lines.value.map((l) => ({
    bankAccountId: l.bankAccountId || null,
    label: l.label.trim(),
    mask: l.mask.trim().slice(-4) || null,
    endingCents: toCents(l.ending) ?? 0,
    unclearedCents: toCents(l.uncleared) ?? 0,
    inTransitCents: toCents(l.inTransit) ?? 0,
  })),
);
const statementCents = computed(() => parsedLines.value.reduce((s, l) => s + lineCash(l), 0));
const fundLines = computed(() => activeFunds.value.map((f) => ({ fundId: f.id, cents: toCents(fundFigures.value[f.id]) ?? 0 })).filter((l) => l.cents !== 0));
const fundCents = computed(() => fundLines.value.reduce((s, l) => s + l.cents, 0));
const lineCents = computed(() => statementCents.value - fundCents.value);
const negative = computed(() => negativeLineWords(lineCents.value));
const firstOfMonth = computed(() => /^\d{4}-\d{2}-01$/.test(startDate.value));
const statementDay = computed(() => (firstOfMonth.value ? longDay(dayBefore(startDate.value)) : "the day before"));
const problem = computed(() => {
  if (!firstOfMonth.value) return "The start date has to be the first day of a month.";
  if (parsedLines.value.some((l) => !l.label)) return "Name each bank account.";
  return "";
});

const addLine = () => lines.value.push({ bankAccountId: "", label: "", mask: "", ending: "", uncleared: "", inTransit: "" });
const removeLine = (i: number) => lines.value.splice(i, 1);

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement;
  const picked = [...(input.files ?? [])];
  input.value = "";
  if (!picked.length) return;
  await saving.run("upload", async () => {
    error.value = "";
    try {
      for (const f of picked) {
        const id = await uploadOpeningFile(props.orgId, f);
        fileNames.value[id] = f.name;
        files.value.push(id);
      }
    } catch (err) {
      error.value = errorText(err);
    }
  });
}

async function save(): Promise<boolean> {
  error.value = "";
  const r = await $fetch<{ refusals: Array<{ reason: string; ids: string[]; words: string }> }>("/api/org/money/opening", {
    method: "PUT",
    body: { orgId: props.orgId, startDate: startDate.value, statementLines: parsedLines.value, fundLines: fundLines.value, fileIds: files.value, note: note.value.trim() || null },
  });
  refusals.value = r.refusals;
  return true;
}

async function saveDraft() {
  if (problem.value) return;
  await saving.run("draft", async () => {
    try {
      await save();
      toast.success("Draft saved");
      emit("saved");
    } catch (e) {
      error.value = errorText(e);
    }
  });
}

async function openBooks() {
  if (problem.value || !files.value.length) return;
  await saving.run("open", async () => {
    try {
      await save();
      if (refusals.value.length) return;
      await $fetch("/api/org/money/opening/open", { method: "POST", body: { orgId: props.orgId, clientKey: crypto.randomUUID() } });
      toast.success(`Books opened on ${longDay(startDate.value)}`);
      emit("opened");
    } catch (e) {
      error.value = errorText(e);
    }
  });
}
</script>

<template>
  <form :ref="saving.root" class="space-y-6" novalidate data-testid="opening-setup" @submit.prevent="openBooks">
    <section class="ios-card p-4 sm:p-6 space-y-3">
      <h2 class="type-card t-text">Start date</h2>
      <p class="text-sm t-text-muted">The first day of your books in HOA Connect. Owners start at zero for the past; anything older comes in later as an approved adjustment.</p>
      <div class="max-w-xs space-y-1.5">
        <Label for="op-start">Start the books on</Label>
        <DateInput id="op-start" v-model="startDate" data-testid="opening-start" />
        <p v-if="!firstOfMonth" class="text-xs text-destructive">Pick the first day of a month.</p>
      </div>
      <p v-if="!record.startDate" class="text-sm t-text-muted" data-testid="opening-save-date">To save the date for Past Years, name one bank account below and press Save Draft. The balances can wait.</p>
    </section>

    <section class="ios-card p-4 sm:p-6 space-y-4">
      <div>
        <h2 class="type-card t-text">Bank statements, {{ statementDay }}</h2>
        <p class="text-sm t-text-muted">One line per account, from the statement. The statement is the figure, not today's bank balance.</p>
      </div>
      <div v-for="(l, i) in lines" :key="i" class="grid gap-3 sm:grid-cols-12 items-end border-b pb-4 last:border-b-0" data-testid="opening-line">
        <div class="sm:col-span-4 space-y-1.5">
          <Label :for="`op-label-${i}`">Account</Label>
          <AppInput :id="`op-label-${i}`" v-model="l.label" placeholder="Operating checking" />
        </div>
        <div class="sm:col-span-1 space-y-1.5">
          <Label :for="`op-mask-${i}`">Last 4</Label>
          <AppInput :id="`op-mask-${i}`" v-model="l.mask" inputmode="numeric" maxlength="4" />
        </div>
        <div class="sm:col-span-2 space-y-1.5">
          <Label :for="`op-end-${i}`">Ending balance</Label>
          <AppInput :id="`op-end-${i}`" v-model="l.ending" inputmode="decimal" placeholder="0.00" data-testid="opening-ending" />
        </div>
        <div class="sm:col-span-2 space-y-1.5">
          <Label :for="`op-unc-${i}`">Checks not yet cleared</Label>
          <AppInput :id="`op-unc-${i}`" v-model="l.uncleared" inputmode="decimal" placeholder="0.00" />
        </div>
        <div class="sm:col-span-2 space-y-1.5">
          <Label :for="`op-tr-${i}`">Deposits not yet credited</Label>
          <AppInput :id="`op-tr-${i}`" v-model="l.inTransit" inputmode="decimal" placeholder="0.00" />
        </div>
        <div class="sm:col-span-1 flex sm:justify-end">
          <AppButton v-if="lines.length > 1" type="button" variant="ghost" size="sm" :aria-label="`Remove ${l.label || 'this account'}`" @click="removeLine(i)">
            <Icon name="lucide:x" class="w-4 h-4" />
          </AppButton>
        </div>
        <p class="sm:col-span-12 text-xs t-text-muted tabular-nums">Cash on the statement day: {{ centsUsd(lineCash(parsedLines[i]!)) }}</p>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <AppButton type="button" variant="outline" size="sm" @click="addLine"><Icon name="lucide:plus" class="w-4 h-4 mr-1" />Add an Account</AppButton>
        <p class="text-sm font-medium t-text tabular-nums" data-testid="opening-statement-total">Statements total {{ centsUsd(statementCents) }}</p>
      </div>
      <div class="space-y-2">
        <Label for="op-files">The statements</Label>
        <ul v-if="files.length" class="text-sm space-y-1">
          <li v-for="(id, i) in files" :key="id" class="flex items-center gap-2">
            <Icon name="lucide:file-text" class="w-4 h-4 t-text-muted" />
            <a :href="fileUrl(orgId, id)" target="_blank" rel="noopener" class="t-text-accent hover:underline">{{ fileNames[id] || `Bank statement ${i + 1}` }}</a>
            <AppButton type="button" variant="ghost" size="sm" :aria-label="`Remove ${fileNames[id] || `bank statement ${i + 1}`}`" @click="files.splice(i, 1)"><Icon name="lucide:x" class="w-3.5 h-3.5" /></AppButton>
          </li>
        </ul>
        <p v-if="saving.is('upload')" class="text-sm t-text-muted" role="status">Uploading…</p>
        <input id="op-files" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple class="text-sm" data-testid="opening-file" @change="onFiles" />
        <p class="text-xs t-text-muted">A PDF or a photo, 4 MB each. Filed in Records › Opening balances.</p>
      </div>
    </section>

    <section class="ios-card p-4 sm:p-6 space-y-4">
      <div>
        <h2 class="type-card t-text">Opening cash by fund, {{ firstOfMonth ? longDay(startDate) : "the start date" }}</h2>
        <p class="text-sm t-text-muted">As much as the board can say today. Leave a fund empty if you don't know yet: what isn't placed stays under review.</p>
      </div>
      <div v-for="f in activeFunds" :key="f.id" class="grid grid-cols-[1fr_10rem] items-center gap-3">
        <Label :for="`op-fund-${f.id}`">{{ f.name }}</Label>
        <AppInput :id="`op-fund-${f.id}`" v-model="fundFigures[f.id]" inputmode="decimal" placeholder="0.00" class="text-right tabular-nums" :data-testid="`opening-fund-${f.kind}`" />
      </div>
      <div class="grid grid-cols-[1fr_10rem] items-center gap-3 border-t pt-3">
        <p class="text-sm font-medium t-text">Opening balance under review</p>
        <p class="text-right tabular-nums font-medium" :class="lineCents < 0 ? 'text-destructive' : 't-text'" data-testid="opening-line-under-review">{{ centsUsd(lineCents) }}</p>
      </div>
      <p v-if="negative" class="text-sm text-destructive">{{ negative }}</p>
      <p class="text-xs t-text-muted">Funds {{ centsUsd(fundCents) }} + under review {{ centsUsd(lineCents) }} = the statements' {{ centsUsd(statementCents) }}.</p>
      <div class="space-y-1.5">
        <Label for="op-note">Note (optional)</Label>
        <AppTextarea id="op-note" v-model="note" rows="2" placeholder="The CPA is rebuilding 2024 to 2026." />
      </div>
    </section>

    <div v-if="refusals.length" role="alert" class="ios-card p-4 space-y-1 border-destructive/40" data-testid="opening-refusals">
      <p v-for="r in refusals" :key="r.reason" class="text-sm text-destructive">{{ r.words }}</p>
    </div>
    <p v-if="record.plan?.insideWords" class="text-sm t-text-muted">{{ record.plan.insideWords }}</p>
    <p v-if="problem" class="text-sm text-destructive">{{ problem }}</p>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>

    <div class="flex flex-wrap justify-end gap-2">
      <AppButton type="button" variant="outline" :saving="saving.is('draft')" :disabled="!!problem" data-testid="opening-save" @click="saveDraft">
        Save Draft
      </AppButton>
      <AppButton type="submit" :saving="saving.is('open')" saving-label="Opening…" :disabled="!!problem || !files.length" data-testid="opening-open">
        Open the Books
      </AppButton>
    </div>
    <p v-if="!files.length" class="text-xs t-text-muted text-right">Attach the bank statement to open the books.</p>
  </form>
</template>
