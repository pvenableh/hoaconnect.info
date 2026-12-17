<script setup lang="ts">
/**
 * The books check (docs/spec-payments-exact.md §9) on the Reports tab: green,
 * or each failing rule with the rows behind it. Admins and board seats only:
 * GET /api/org/money/books-check refuses anyone else, and the panel then stays
 * hidden.
 */
const props = defineProps<{ orgId: string | null | undefined }>();

interface Failure { message: string; rows: Array<{ collection: string; id: string }> }
interface Rule { rule: number; title: string; ok: boolean; checked: number; failures: Failure[]; skipped?: string }
interface Result { ok: boolean; checkedAt: string; rules: Rule[] }

const { data, status, refresh } = await useAsyncData(
  `admin-payments-books-check-${props.orgId}`,
  async () => {
    if (!props.orgId) return null;
    return await $fetch<Result>("/api/org/money/books-check", { query: { orgId: props.orgId } }).catch(() => null);
  },
  { watch: [() => props.orgId], server: false }
);

const pending = computed(() => status.value === "idle" || status.value === "pending");
const failing = computed(() => (data.value?.rules ?? []).filter((r) => !r.ok));
// A rule that could not run passes, with its reason as a grey line (rule 28 without Stripe).
const skipped = computed(() => (data.value?.rules ?? []).filter((r) => r.ok && r.skipped));
const rowLabel = (r: { collection: string; id: string }) =>
  `${({ payment_transactions: "payment", payment_requests: "charge", payment_allocations: "allocation", hoa_members: "member", finance_funds: "fund" } as Record<string, string>)[r.collection] ?? r.collection} ${r.id.slice(0, 8)}`;
const checkedAt = computed(() =>
  data.value ? new Date(data.value.checkedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : ""
);
</script>

<template>
  <div v-if="data" class="ios-card overflow-hidden" data-testid="reports-books-check">
    <div class="flex items-center justify-between gap-2 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.08]">
      <div>
        <h3 class="font-semibold t-text">Books check</h3>
        <p class="text-xs t-text-muted">Payments, charges, statements and funds agree. Checked at {{ checkedAt }}.</p>
      </div>
      <AppButton variant="outline" size="sm" class="rounded-md" :disabled="pending" @click="refresh()">
        <Icon name="lucide:refresh-cw" class="w-3.5 h-3.5 mr-1" /> Check again
      </AppButton>
    </div>

    <div v-if="data.ok" class="flex items-center gap-2 px-4 py-3 text-sm" data-testid="books-check-green">
      <Icon name="lucide:circle-check" class="w-4 h-4 text-emerald-600 shrink-0" />
      <span class="t-text">All {{ data.rules.length }} checks pass.</span>
    </div>

    <ul v-if="skipped.length" class="px-4 pb-2.5 space-y-0.5" :class="data.ok ? '' : 'pt-2.5 border-b border-black/[0.04] dark:border-white/[0.05]'">
      <li v-for="r in skipped" :key="r.rule" class="text-xs t-text-muted" data-testid="books-check-skipped">
        {{ r.rule }}. {{ r.title }} — {{ r.skipped }}
      </li>
    </ul>

    <ul v-else class="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
      <li v-for="r in failing" :key="r.rule" class="px-4 py-3 text-sm" data-testid="books-check-failure">
        <div class="flex items-start gap-2">
          <Icon name="lucide:circle-x" class="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div class="min-w-0">
            <p class="t-text font-medium">{{ r.rule }}. {{ r.title }}</p>
            <p class="text-xs t-text-muted">{{ r.failures.length }} of {{ r.checked }} failing</p>
            <ul class="mt-1.5 space-y-1.5">
              <li v-for="(f, i) in r.failures.slice(0, 25)" :key="i">
                <p class="t-text">{{ f.message }}</p>
                <p class="text-xs t-text-muted break-all">{{ f.rows.map(rowLabel).join(", ") }}</p>
              </li>
            </ul>
            <p v-if="r.failures.length > 25" class="text-xs t-text-muted mt-1">and {{ r.failures.length - 25 }} more</p>
          </div>
        </div>
      </li>
      <li class="px-4 py-2.5 text-xs t-text-muted">
        {{ data.rules.length - failing.length }} of {{ data.rules.length }} checks pass.
      </li>
    </ul>
  </div>
</template>
