<!--
  PaymentRequestFines — a violation request's fines, with Add a Fine in its ⋯
  (docs/spec-payments-desk.md §6.2). Shows nothing to someone who may not see
  them (403), or where payments are off.
-->
<script setup lang="ts">
import { CHARGE_STATUS_LABEL } from "#core/app/composables/useChargesResource";

const props = defineProps<{ orgId: string | null; requestId: string; requestTitle?: string | null }>();
const emit = defineEmits<{ added: [] }>();

interface Fine { id: string; title: string; amount: number; remaining: number; status: string; dueDate: string | null; member: string }
const data = ref<{ canAdd: boolean; hasHome: boolean; quickbooksLeads: boolean; fines: Fine[] } | null>(null);
async function load() {
  if (!props.orgId) return;
  try {
    data.value = await $fetch("/api/org/money/fines", { query: { orgId: props.orgId, requestId: props.requestId } });
  } catch {
    data.value = null;
  }
}
onMounted(load);
watch(() => [props.orgId, props.requestId], load);

const open = ref(false);
const items = computed(() =>
  data.value?.canAdd && data.value.hasHome
    ? [{ label: "Add a Fine", icon: "lucide:gavel", testid: "request-add-fine", onSelect: () => { open.value = true; } }]
    : [],
);
const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
const statusWords = (f: Fine) =>
  f.status === "partially_paid" ? `${usd(f.remaining)} left` : (CHARGE_STATUS_LABEL[f.status] ?? "Due");

async function saved() {
  await load();
  emit("added");
}
</script>

<template>
  <section v-if="data && (data.fines.length || data.canAdd)" class="space-y-2" data-testid="request-fines">
    <div class="flex items-center justify-between gap-2">
      <h2 class="type-section">Fines</h2>
      <AppHeaderMore :items="items" all-widths />
    </div>
    <AppGroupedList v-if="data.fines.length" as="ul">
      <li v-for="f in data.fines" :key="f.id">
        <AppGroupedRow :title="f.title" :meta="`${f.member} · ${statusWords(f)}`" :trailing="usd(f.amount)" data-testid="request-fine" />
      </li>
    </AppGroupedList>
    <p v-else class="type-meta t-text-muted px-4">
      {{ data.quickbooksLeads ? "QuickBooks makes this community's charges. Add a fine there." : data.hasHome ? "No fines on this violation." : "Link this request to a home first." }}
    </p>
    <PaymentFineSheet v-model:open="open" :org-id="orgId" :request-id="requestId" :request-title="requestTitle" @saved="saved" />
  </section>
</template>
