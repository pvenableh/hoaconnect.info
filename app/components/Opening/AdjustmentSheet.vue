<!--
  OpeningAdjustmentSheet — Ask for an Adjustment (package 4.11,
  docs/spec-payments-desk.md §21.4, D-73). "Move to a fund" (from under review
  into a fund, or back) or "Correct the bank statement" (the difference goes to
  the line). The reason and the accountant's document are required; the sheet
  shows the line before and after. Ask the Board opens an `opening` approval;
  nothing moves until the board approves it. Admin or the Treasurer.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsUsd, errorText, toCents, uploadOpeningFile, type OpeningAnswer } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ asked: [] }>();

const kind = ref<"fund" | "statement">("fund");
const direction = ref<"in" | "out">("in");
const fundId = ref("");
const amount = ref("");
const lineIndex = ref(0);
const corrected = ref("");
const year = ref("");
const reason = ref("");
const documentId = ref<string | null>(null);
const saving = useSaving();
const error = ref("");
const clientKey = ref("");

const funds = computed(() => props.record.funds.filter((f) => f.status === "active"));
watch(open, (v) => {
  if (!v) return;
  clientKey.value = crypto.randomUUID();
  kind.value = "fund";
  direction.value = "in";
  fundId.value = funds.value.find((f) => f.kind === "reserve")?.id ?? funds.value[0]?.id ?? "";
  amount.value = "";
  lineIndex.value = 0;
  corrected.value = "";
  year.value = "";
  reason.value = "";
  documentId.value = null;
  error.value = "";
});

const fund = computed(() => funds.value.find((f) => f.id === fundId.value) ?? null);
const statementLine = computed(() => props.record.statementLines[lineIndex.value] ?? null);
/** Signed cents the adjustment asks for. */
const signed = computed(() => {
  if (kind.value === "fund") {
    const c = toCents(amount.value) ?? 0;
    return direction.value === "in" ? c : -c;
  }
  const l = statementLine.value;
  const to = toCents(corrected.value);
  return l && to != null ? to - l.endingCents : 0;
});
const lineAfter = computed(() => (kind.value === "fund" ? props.record.underReviewCents - signed.value : props.record.underReviewCents + signed.value));
const problem = computed(() => {
  if (kind.value === "fund") {
    if (!fund.value) return "Pick the fund.";
    if (!(toCents(amount.value) ?? 0)) return "Enter the amount.";
    if (signed.value > props.record.availableCents) return `Only ${centsUsd(Math.max(0, props.record.availableCents))} is under review.`;
    if (-signed.value > fund.value.openingNowCents) return `${fund.value.name} opens at ${centsUsd(fund.value.openingNowCents)}.`;
  } else if (!signed.value) return "Enter the corrected ending balance.";
  if (!reason.value.trim()) return "Say why.";
  if (!documentId.value) return "Attach the accountant's document.";
  return "";
});

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = "";
  if (!f) return;
  await saving.run("file", async () => {
    error.value = "";
    try {
      documentId.value = await uploadOpeningFile(props.orgId, f);
    } catch (err) {
      error.value = errorText(err);
    }
  });
}

async function ask() {
  if (problem.value) return;
  await saving.run(async () => {
    error.value = "";
    try {
      await $fetch("/api/org/money/opening/adjustments", {
        method: "POST",
        body: {
          orgId: props.orgId,
          clientKey: clientKey.value,
          kind: kind.value,
          fundId: kind.value === "fund" ? fundId.value : null,
          amount: signed.value / 100,
          year: year.value ? Number(year.value) : null,
          reason: kind.value === "statement" && statementLine.value ? `${statementLine.value.label}: ${reason.value.trim()}` : reason.value.trim(),
          documentId: documentId.value,
        },
      });
      toast.success("Sent to the board");
      open.value = false;
      emit("asked");
    } catch (e) {
      error.value = errorText(e);
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Ask for an Adjustment" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="opening-adjustment-sheet" @submit.prevent="ask">
      <AppSegmentedControl
        v-model="kind"
        :items="[{ value: 'fund', label: 'Move to a fund' }, { value: 'statement', label: 'Correct the bank statement' }]"
        fill
        size="sm"
        label="What to adjust"
      />
      <template v-if="kind === 'fund'">
        <div class="space-y-1.5">
          <Label for="adj-fund">Fund</Label>
          <select id="adj-fund" v-model="fundId" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="adj-fund">
            <option v-for="f in funds" :key="f.id" :value="f.id">{{ f.name }} (opens at {{ centsUsd(f.openingNowCents) }})</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="adj-direction">Direction</Label>
          <select id="adj-direction" v-model="direction" class="w-full px-3 py-2 border rounded-md bg-background">
            <option value="in">From under review into {{ fund?.name ?? "the fund" }}</option>
            <option value="out">From {{ fund?.name ?? "the fund" }} back to under review</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="adj-amount">Amount</Label>
          <div class="flex items-center gap-1.5"><span class="t-text-muted">$</span><AppInput id="adj-amount" v-model="amount" inputmode="decimal" class="flex-1" data-testid="adj-amount" /></div>
        </div>
      </template>
      <template v-else>
        <div class="space-y-1.5">
          <Label for="adj-line">Statement</Label>
          <select id="adj-line" v-model.number="lineIndex" class="w-full px-3 py-2 border rounded-md bg-background">
            <option v-for="(l, i) in record.statementLines" :key="i" :value="i">{{ l.label }}{{ l.mask ? ` ••${l.mask}` : "" }} ({{ centsUsd(l.endingCents) }})</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="adj-corrected">Corrected ending balance</Label>
          <div class="flex items-center gap-1.5"><span class="t-text-muted">$</span><AppInput id="adj-corrected" v-model="corrected" inputmode="decimal" class="flex-1" /></div>
        </div>
      </template>
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <Label for="adj-year">Year confirmed (optional)</Label>
          <AppInput id="adj-year" v-model="year" inputmode="numeric" maxlength="4" placeholder="2025" />
        </div>
      </div>
      <div class="space-y-1.5">
        <Label for="adj-reason">Reason</Label>
        <AppTextarea id="adj-reason" v-model="reason" rows="2" placeholder="2025 reserve contributions confirmed by the accountant" data-testid="adj-reason" />
      </div>
      <div class="space-y-1.5">
        <Label for="adj-doc">The accountant's document</Label>
        <p v-if="documentId" class="text-sm t-text flex items-center gap-1.5"><Icon name="lucide:file-check" class="w-4 h-4" />Attached</p>
        <p v-if="saving.is('file')" class="text-sm t-text-muted" role="status">Uploading…</p>
        <input id="adj-doc" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" class="text-sm" data-testid="adj-doc" @change="onFile" />
      </div>
      <p class="text-sm t-text-muted tabular-nums" data-testid="adj-line-after">Under review {{ centsUsd(record.underReviewCents) }} → {{ centsUsd(lineAfter) }}</p>
      <p v-if="problem" class="text-sm t-text-muted">{{ problem }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="!!problem" data-testid="adj-ask">
          Ask the Board
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
