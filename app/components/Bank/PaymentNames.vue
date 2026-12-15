<!--
  BankPaymentNames — the names a unit or a vendor goes by at the bank
  (docs/spec-bank-accounts.md §12). With `unit-id`, that unit's names (the unit
  page); without, every unit's and vendor's (Money hub › Bank).

  A name is changed (the old one ends and stays in the history), fixed (a typo,
  in place), ended or put back. Never deleted. For admins and board seats; the
  routes decide, and the section is absent for anyone else and before the
  records exist on this server.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate, type PaymentName } from "./bank";

const props = withDefaults(defineProps<{ orgId: string; unitId?: string | null; version?: number }>(), { unitId: null, version: 0 });
const emit = defineEmits<{ changed: [] }>();

interface Answer { canEdit: boolean; names: PaymentName[] }
const { data, refresh } = await useAsyncData<Answer | null>(
  () => `payment-names-${props.orgId}-${props.unitId ?? "all"}`,
  // 403 (not the board) and 409 (not on this server yet) are both "nothing here".
  () => $fetch<Answer>("/api/org/payment-names", { query: { orgId: props.orgId, ...(props.unitId ? { unit: props.unitId } : {}) } }).catch(() => null),
  { server: false, watch: [() => props.orgId, () => props.unitId, () => props.version], default: () => null },
);
const names = computed(() => data.value?.names ?? []);
const current = computed(() => names.value.filter((n) => !n.end_date));
const past = computed(() => names.value.filter((n) => n.end_date).sort((a, b) => String(b.end_date).localeCompare(String(a.end_date))));
const showPast = ref(false);

const sheetOpen = ref(false);
const mode = ref<"add" | "change" | "correct" | "end" | "details">("add");
const editing = ref<PaymentName | null>(null);
function open(m: typeof mode.value, n: PaymentName | null = null) {
  mode.value = m;
  editing.value = n;
  sheetOpen.value = true;
}
async function done() {
  await refresh();
  emit("changed");
}
const saving = useSaving({ rows: true });
async function reopen(n: PaymentName) {
  await saving.run(n.id, async () => {
    try {
      await $fetch(`/api/org/payment-names/${encodeURIComponent(n.id)}`, { method: "PATCH", body: { orgId: props.orgId, action: "reopen" } });
      toast.success("Name put back");
      await done();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

/** "Unit 308 · Holds title · Since Jun 1, 2024 · added by Jane Ames". */
const details = (n: PaymentName) =>
  [
    props.unitId ? null : n.party?.label,
    n.holds_title ? (n.end_date ? "Held title" : "Holds title") : null,
    n.end_date ? `${n.start_date ? `${fdate(n.start_date)} to ` : "Until "}${fdate(n.end_date)}` : n.start_date ? `Since ${fdate(n.start_date)}` : null,
    n.end_date ? (n.ended_by ? `ended by ${n.ended_by}` : null) : n.added_by ? `added by ${n.added_by}` : null,
  ].filter(Boolean).join(" · ");
</script>

<template>
  <section v-if="data" class="ios-card p-5 space-y-3" aria-labelledby="payment-names-title" data-testid="payment-names">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <Icon name="lucide:badge-dollar-sign" class="size-5 t-text-secondary" aria-hidden="true" />
        <h2 id="payment-names-title" class="type-card t-text">Names on payments</h2>
        <span class="text-xs t-text-muted">{{ current.length }} current</span>
      </div>
      <AppButton v-if="data.canEdit" size="sm" variant="outline" @click="open('add')"><Icon name="lucide:plus" class="size-4" /> Add</AppButton>
    </div>
    <p class="text-sm t-text-muted">
      How {{ unitId ? "this unit appears" : "units and vendors appear" }} on bank statements, such as a company that holds title. Used to suggest whose payment it is.
    </p>

    <ul v-if="current.length" class="divide-y t-border-divider">
      <li v-for="n in current" :key="n.id" class="flex items-center gap-3 py-2" :data-name="n.id">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium t-text break-words">{{ n.name }}</p>
          <p v-if="details(n)" class="text-xs t-text-muted">{{ details(n) }}</p>
        </div>
        <DropdownMenu v-if="data.canEdit">
          <DropdownMenuTrigger as-child>
            <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for ${n.name}`"><Icon name="lucide:ellipsis" /></AppButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <DropdownMenuItem @select="open('change', n)"><Icon name="lucide:replace" class="w-4 h-4 mr-2" /> Name Changed</DropdownMenuItem>
            <DropdownMenuItem @select="open('correct', n)"><Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Fix a Typo</DropdownMenuItem>
            <DropdownMenuItem @select="open('details', n)"><Icon name="lucide:calendar" class="w-4 h-4 mr-2" /> Edit Details</DropdownMenuItem>
            <DropdownMenuItem @select="open('end', n)"><Icon name="lucide:log-out" class="w-4 h-4 mr-2" /> No Longer Used</DropdownMenuItem>
          </AppDropdownMenuContent>
        </DropdownMenu>
      </li>
    </ul>
    <AppEmptyState v-else icon="lucide:badge-dollar-sign" title="No names yet" :description="data.canEdit ? 'Add the name as it appears on the bank statement.' : 'The board adds them here.'" size="sm" />

    <div v-if="past.length" class="pt-3 border-t t-border">
      <AppButton variant="ghost" size="sm" :aria-expanded="showPast" @click="showPast = !showPast">
        <Icon :name="showPast ? 'lucide:chevron-down' : 'lucide:chevron-right'" class="size-4" /> Earlier names ({{ past.length }})
      </AppButton>
      <ul v-if="showPast" class="divide-y t-border-divider" data-testid="payment-names-past">
        <li v-for="n in past" :key="n.id" class="flex items-center gap-3 py-2">
          <div class="min-w-0 flex-1">
            <p class="text-sm t-text break-words">{{ n.name }}</p>
            <p class="text-xs t-text-muted">{{ details(n) }}</p>
          </div>
          <AppButton v-if="data.canEdit" variant="ghost" size="sm" :saving="saving.is(n.id)" @click="reopen(n)">Put Back</AppButton>
        </li>
      </ul>
    </div>

    <BankPaymentNameSheet v-model:open="sheetOpen" :org-id="orgId" :unit-id="unitId" :mode="mode" :name="editing" @done="done" />
  </section>
</template>
