<!--
  PaymentFiles — "Invoices and receipts" on Finances (docs/spec-transaction-files.md
  §5): past payments with a file owners may open, newest first, each with what
  it was for. The board sees the same list, with what owners cannot open yet
  marked. Draws nothing while loading, when there are none, or on a failed read.
-->
<script setup lang="ts">
import { formatDay } from "#core/shared/ledger/entries";
import type { PaymentWithFiles } from "#core/shared/bank/transaction-files";
import { money } from "./money";

const props = defineProps<{ orgId: string; year: number; month: string | null; fund: string | null; board: boolean }>();
const PAGE = 10;

const payments = ref<PaymentWithFiles[]>([]);
const limit = ref(PAGE);
async function read() {
  const { orgId, year } = props;
  payments.value = [];
  try {
    const r = await $fetch<{ payments?: PaymentWithFiles[] }>("/api/org/money/payment-files", { query: { orgId, year } });
    if (orgId === props.orgId && year === props.year) payments.value = r.payments ?? [];
  } catch {
    // The figures above stand without it.
  }
}
onMounted(read);
watch(() => [props.orgId, props.year], read);
watch(() => [props.orgId, props.year, props.month, props.fund], () => (limit.value = PAGE));

const visible = computed(() => payments.value.filter((p) => (!props.month || p.date.startsWith(props.month)) && (!props.fund || p.fundIds.includes(props.fund))));
const href = (id: string) => `/api/org/money/payment-files/${encodeURIComponent(id)}?orgId=${encodeURIComponent(props.orgId)}`;
/** Two invoices on one payment: "Invoice 1", "Invoice 2". */
const labelOf = (p: PaymentWithFiles, n: number) => {
  const { label } = p.files[n]!;
  const same = p.files.filter((f) => f.label === label);
  return same.length > 1 ? `${label} ${same.indexOf(p.files[n]!) + 1}` : label;
};
</script>

<template>
  <section v-if="visible.length" class="ios-card p-4 space-y-2 finances-no-print" aria-labelledby="fin-files" data-testid="finances-files">
    <h2 id="fin-files" class="type-card">Invoices and receipts</h2>
    <p class="type-meta">{{ board ? "What owners can open, or will once its month is shared." : "The papers behind what was paid." }}</p>
    <ul class="divide-y divide-[var(--theme-divider)]">
      <li v-for="p in visible.slice(0, limit)" :key="p.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2" data-testid="finances-file-row">
        <span class="min-w-0 flex-1 basis-48">
          <span class="type-body block">{{ p.vendor ?? p.words }}</span>
          <span class="type-meta">{{ formatDay(p.date) }}<template v-if="p.vendor"> · {{ p.words }}</template><template v-if="p.waiting"> · Not shared with owners yet</template></span>
        </span>
        <span class="type-body tabular-nums">{{ p.amount > 0 ? "+" : "" }}{{ money(Math.abs(p.amount)) }}</span>
        <span class="flex flex-wrap gap-x-4">
          <a v-for="(f, n) in p.files" :key="f.id" :href="href(f.id)" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center gap-1.5 text-sm underline" :aria-label="`Open the ${labelOf(p, n).toLowerCase()} for ${p.words}, ${formatDay(p.date)}`">
            <Icon name="lucide:paperclip" class="size-4" aria-hidden="true" />{{ labelOf(p, n) }}
          </a>
        </span>
      </li>
    </ul>
    <AppButton v-if="visible.length > limit" variant="outline" size="sm" data-testid="finances-files-more" @click="limit += 50">Show More · {{ visible.length - limit }} left</AppButton>
  </section>
</template>
