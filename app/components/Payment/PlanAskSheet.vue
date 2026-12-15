<!--
  PaymentPlanAskSheet — ask the board to split what is past due on one home
  into monthly payments (docs/spec-payment-plans.md §8.1): what it covers, how
  many payments, the first date, the schedule, autopay and a note. The server
  prices it (GET payment-plans/preview) and takes the ask (POST payment-plans);
  this screen computes no money.

  The owner opens it from an overdue bill; an admin or a board seat opens it
  from the collections desk on a household's behalf (`staff`), where there is
  no autopay switch: only the owner signs for that.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars } from "#core/shared/money/who-paid";
import { planMoney, scheduleSentence, shortDay } from "#core/shared/billing/payment-plan-view";
import type { PlanInstallment, PlanRules } from "#core/shared/billing/payment-plan";
import { failureReason } from "#core/shared/failure-reason";

interface Preview {
  unit: string;
  household: string | null;
  today: string;
  rules: PlanRules;
  firstDue: { chosen: string; default: string; from: string; to: string };
  count: number;
  maxCount: number;
  totalCents: number;
  covered: Array<{ id: string; title: string | null; dueDate: string | null; amountCents: number }>;
  installments: PlanInstallment[] | null;
  refused: string | null;
  scheduleRefused: string | null;
  existing: { id: string; status: string } | null;
  autopay: { hasMethod: boolean; ceilingCents: number | null; nextDuesCents?: number };
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    orgId: string | null;
    unitId: string | null;
    /** The household, when it isn't the caller's own (a managed owner, or staff asking). */
    memberId?: string | null;
    /** Asked on the household's behalf by an admin or a board seat. */
    staff?: boolean;
    /** The demo community: everything reads, nothing is sent. */
    demo?: boolean;
    /** The caller's own home: they may turn autopay on for it. */
    ownHome?: boolean;
  }>(),
  { memberId: null, staff: false, demo: false, ownHome: false },
);
const emit = defineEmits<{ "update:open": [value: boolean]; asked: []; withdrawn: [] }>();

const { confirm } = useConfirm();
const preview = ref<Preview | null>(null);
const failed = ref(false);
const count = ref<number | null>(null);
const firstDue = ref("");
const showLines = ref(false);
const autopay = ref(false);
const autopaySheet = ref(false);
const note = ref("");
const saving = useSaving();
const error = ref<string | null>(null);
/** Sent from here: the plan's id and the day it was asked. */
const sent = ref<{ id: string; day: string } | null>(null);
let clientKey = "";
let reads = 0;

async function read() {
  const orgId = props.orgId;
  const unitId = props.unitId;
  if (!orgId || !unitId) return;
  const mine = ++reads;
  failed.value = false;
  try {
    const next = await $fetch<Preview>("/api/org/money/payment-plans/preview", {
      query: {
        orgId,
        unitId,
        ...(props.memberId ? { memberId: props.memberId } : {}),
        ...(count.value ? { count: count.value } : {}),
        ...(firstDue.value ? { firstDue: firstDue.value } : {}),
      },
    });
    // A later read (another count or date) wins.
    if (mine !== reads) return;
    preview.value = next;
    count.value = next.count;
    firstDue.value = next.firstDue.chosen;
  } catch (e: any) {
    if (mine !== reads) return;
    failed.value = true;
    error.value = failureReason(e, "") || null;
  }
}

watch(
  () => [props.open, props.unitId, props.memberId] as const,
  ([open]) => {
    if (!open) return;
    preview.value = null;
    failed.value = false;
    count.value = null;
    firstDue.value = "";
    showLines.value = false;
    autopay.value = false;
    note.value = "";
    error.value = null;
    sent.value = null;
    clientKey = crypto.randomUUID();
    void read();
  },
  { immediate: true },
);

function step(by: number) {
  const p = preview.value;
  if (!p || count.value == null) return;
  const next = Math.min(p.maxCount, Math.max(2, count.value + by));
  if (next === count.value) return;
  count.value = next;
  void read();
}

function chooseDate(value: string) {
  if (value === firstDue.value) return;
  firstDue.value = value;
  // A half-typed date waits for the rest.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) void read();
}

function setAutopay(on: boolean) {
  autopay.value = on;
  // Without autopay already on, the authorization is signed here (§6).
  if (on && !preview.value?.autopay.hasMethod) autopaySheet.value = true;
}
function closeAutopay() {
  autopaySheet.value = false;
  if (!preview.value?.autopay.hasMethod) autopay.value = false;
}
async function autopaySaved() {
  autopaySheet.value = false;
  if (preview.value) preview.value = { ...preview.value, autopay: { ...preview.value.autopay, hasMethod: true } };
  await read();
}

const sentence = computed(() => (preview.value?.installments ? scheduleSentence(preview.value.installments) : ""));
/** The autopay limit is under a payment plus the dues due beside it: the run would be held (§6). */
const overCeiling = computed(() => {
  const p = preview.value;
  if (!autopay.value || !p?.autopay.ceilingCents || !p.installments) return false;
  return p.autopay.ceilingCents < Math.max(...p.installments.map((i) => i.cents)) + (p.autopay.nextDuesCents ?? 0);
});
const blocked = computed(() => preview.value?.refused ?? null);
const canSend = computed(
  () => !!preview.value?.installments && !preview.value.scheduleRefused && !blocked.value && !props.demo && /^\d{4}-\d{2}-\d{2}$/.test(firstDue.value),
);

async function send() {
  const p = preview.value;
  if (!canSend.value || !p || !props.orgId || !props.unitId) return;
  await saving.run("send", async () => {
    error.value = null;
    try {
      const res = await $fetch<{ plan: { id: string } }>("/api/org/money/payment-plans", {
        method: "POST",
        body: {
          orgId: props.orgId,
          ...(props.memberId ? { memberId: props.memberId } : {}),
          unitId: props.unitId,
          count: count.value,
          firstDue: firstDue.value,
          autopay: autopay.value,
          note: note.value.trim() || null,
          clientKey,
        },
      });
      sent.value = { id: res.plan.id, day: p.today };
      toast.success("Sent to the board");
      emit("asked");
    } catch (e: any) {
      error.value = failureReason(e, "That didn't go through. Try again.");
    }
  });
}

async function withdraw() {
  const asked = sent.value;
  if (!asked || !props.orgId || saving.active.value) return;
  const ok = await confirm({ title: "Withdraw this ask?", body: "The board stops deciding it. What is past due stays owed.", confirmLabel: "Withdraw" });
  if (!ok) return;
  await saving.run("withdraw", async () => {
    error.value = null;
    try {
      await $fetch(`/api/org/money/payment-plans/${asked.id}/withdraw`, { method: "POST", body: { orgId: props.orgId } });
      toast.success("Withdrawn");
      emit("withdrawn");
      emit("update:open", false);
    } catch (e: any) {
      error.value = failureReason(e, "That didn't go through. Try again.");
    }
  });
}

const title = computed(() => (props.staff && preview.value?.household ? `Payment plan for ${preview.value.household}` : "Payment plan"));
</script>

<template>
  <AppBottomSheet :open="open" :title="title" :description="preview?.unit" :detents="['large']" close-button @update:open="emit('update:open', $event)">
    <div :ref="saving.root" class="space-y-4" data-testid="plan-ask-sheet">
      <p v-if="failed" class="text-sm t-text-muted" data-testid="plan-ask-failed">{{ error || "The plan could not be priced. Close and try again." }}</p>
      <div v-else-if="!preview" class="space-y-2" aria-busy="true">
        <div v-for="i in 3" :key="i" class="river-skeleton h-12 w-full rounded-lg" />
      </div>

      <div v-else-if="sent" class="space-y-3" data-testid="plan-ask-sent">
        <p class="type-body t-text">Asked on {{ shortDay(sent.day) }}. The board will answer.</p>
        <p class="type-meta t-text-muted">No late fee or interest is added to it while the board decides.</p>
        <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
      </div>

      <p v-else-if="blocked" class="type-body t-text-muted" data-testid="plan-ask-refused">{{ blocked }}</p>

      <template v-else>
        <div class="space-y-2">
          <p class="type-body t-text tabular-nums" data-testid="plan-total">{{ planMoney(preview.totalCents) }} is past due.</p>
          <AppButton variant="link" size="sm" class="h-auto min-h-11 p-0" :aria-expanded="showLines" data-testid="plan-lines-toggle" @click="showLines = !showLines">
            {{ showLines ? "Hide what it covers" : "What it covers" }}
          </AppButton>
          <AppGroupedList v-if="showLines" as="ul" aria-label="What the plan covers">
            <li v-for="c in preview.covered" :key="c.id" data-testid="plan-covered">
              <AppGroupedRow :title="c.title ?? 'A charge'" :meta="c.dueDate ? `Due ${shortDay(c.dueDate)}` : undefined" :trailing="dollars(c.amountCents / 100)" />
            </li>
          </AppGroupedList>
        </div>

        <div class="flex items-center justify-between gap-3">
          <span id="plan-count-label" class="type-card">How many payments?</span>
          <div class="flex items-center gap-2" role="group" aria-labelledby="plan-count-label">
            <AppButton variant="outline" size="icon" class="size-11" aria-label="Fewer payments" :disabled="(count ?? 2) <= 2" data-testid="plan-fewer" @click="step(-1)">
              <Icon name="lucide:minus" class="size-4" />
            </AppButton>
            <span class="type-section w-8 text-center tabular-nums" aria-live="polite" data-testid="plan-count">{{ count }}</span>
            <AppButton variant="outline" size="icon" class="size-11" aria-label="More payments" :disabled="(count ?? 2) >= preview.maxCount" data-testid="plan-more" @click="step(1)">
              <Icon name="lucide:plus" class="size-4" />
            </AppButton>
          </div>
        </div>

        <div class="space-y-1.5">
          <label for="plan-first" class="type-card block">First payment</label>
          <DateInput id="plan-first" :model-value="firstDue" :min="preview.firstDue.from" :max="preview.firstDue.to" @update:model-value="chooseDate" />
        </div>

        <p v-if="preview.scheduleRefused" class="text-sm text-destructive" role="alert" data-testid="plan-schedule-refused">{{ preview.scheduleRefused }}</p>
        <div v-else-if="preview.installments" class="space-y-2">
          <p class="type-body t-text" data-testid="plan-sentence">{{ sentence }}</p>
          <PaymentPlanSchedule :installments="preview.installments" />
          <p class="type-meta t-text-muted">Your regular dues are billed as usual.</p>
        </div>

        <div v-if="ownHome && !staff" class="space-y-2">
          <AppGroupedList>
            <div class="flex min-h-11 items-center justify-between gap-3 px-4 py-2">
              <span id="plan-autopay-label" class="type-card">Pay each one automatically</span>
              <AppSwitch :model-value="autopay" :disabled="demo" aria-labelledby="plan-autopay-label" data-testid="plan-autopay" @update:model-value="setAutopay" />
            </div>
          </AppGroupedList>
          <p v-if="overCeiling" class="type-meta t-text-muted px-1" data-testid="plan-over-ceiling">
            Your autopay limit is {{ planMoney(preview.autopay.ceilingCents!) }}. A payment with your dues may be more; then nothing is charged and we tell you.
          </p>
        </div>

        <div class="space-y-1.5">
          <label for="plan-note" class="type-card block">A note to the board (optional)</label>
          <AppTextarea id="plan-note" v-model="note" rows="3" maxlength="1000" data-testid="plan-note" />
        </div>

        <p v-if="demo" class="type-meta t-text-muted" data-testid="plan-demo">Payment plans are read only in the demo.</p>
        <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="plan-error">{{ error }}</p>
      </template>
    </div>

    <template #footer>
      <template v-if="sent">
        <AppButton type="button" variant="outline" class="h-11" :saving="saving.is('withdraw')" saving-label="Withdrawing…" data-testid="plan-withdraw" @click="withdraw">Withdraw</AppButton>
        <AppButton type="button" class="h-11" data-testid="plan-done" @click="emit('update:open', false)">Done</AppButton>
      </template>
      <AppButton v-else-if="preview && !blocked && !failed" type="button" class="h-11 w-full" :saving="saving.is('send')" saving-label="Sending…" :disabled="!canSend" data-testid="plan-send" @click="send">
        Send to the board
      </AppButton>
      <AppButton v-else type="button" variant="outline" class="h-11 w-full" @click="emit('update:open', false)">Close</AppButton>
    </template>
  </AppBottomSheet>

  <PaymentAutopaySheet v-if="ownHome && !staff" :open="autopaySheet" :org-id="orgId" @close="closeAutopay" @saved="autopaySaved" />
</template>
