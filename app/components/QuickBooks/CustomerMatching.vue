<!--
  CustomerMatching — QuickBooks customers to units and the member billed
  (docs/spec-quickbooks.md §6, Decided 2). Open customers come first with a
  suggestion to confirm or change; ignore leaves a customer unbilled. Nothing is
  confirmed by reading: each confirm is a click, or one "Confirm strong matches"
  for the suggestions that name a unit number or address. Confirming makes the
  next sync copy that customer's held invoices and payments.
-->
<script setup lang="ts">
import { STRONG_SCORE, errorOf, isNotConnected, matchLabel, qboOff, type QboCustomer, type QboCustomersAnswer } from "./quickbooks";

const props = defineProps<{ orgId: string; canMatch: boolean; canAdd?: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const { data, status, error, refresh } = await useAsyncData<QboCustomersAnswer | null>(
  () => `qbo-customers-${props.orgId}`,
  async () => {
    try {
      return await $fetch<QboCustomersAnswer>("/api/org/quickbooks/customers", { query: { orgId: props.orgId, limit: 500 } });
    } catch (e) {
      if (qboOff(e) || isNotConnected(e)) return null;
      throw e;
    }
  },
  { server: false, watch: [() => props.orgId], default: () => null },
);
const pending = computed(() => !data.value && (status.value === "idle" || status.value === "pending"));
const open = computed(() => (data.value?.customers ?? []).filter((c) => c.status === "unmatched" || c.status === "suggested"));
const done = computed(() => (data.value?.customers ?? []).filter((c) => c.status === "confirmed" || c.status === "ignored"));
const editable = computed(() => props.canMatch && data.value?.frozen === false);
const strong = computed(() => open.value.filter((c) => c.suggestion?.memberId && c.suggestion.score >= STRONG_SCORE));

// The unit chosen for a row that is not taking its suggestion.
const choice = ref<Record<string, { unitId: string; memberId: string }>>({});
const unitOf = (id: string) => data.value?.units.find((u) => u.id === id);
function pickUnit(c: QboCustomer, unitId: string) {
  const u = unitOf(unitId);
  choice.value = { ...choice.value, [c.id]: { unitId, memberId: u?.owners[0]?.memberId ?? "" } };
}
const pickMember = (c: QboCustomer, memberId: string) => (choice.value = { ...choice.value, [c.id]: { unitId: choice.value[c.id]?.unitId ?? "", memberId } });

const saving = useSaving();

// Homes with no QuickBooks customer, when this server can add them (spec-quickbooks-push §3.4).
const missing = computed(() => {
  const matched = new Set((data.value?.customers ?? []).filter((c) => c.status === "confirmed").map((c) => c.unitId));
  return (data.value?.units ?? []).filter((u) => !matched.has(u.id));
});
async function addMissing() {
  await saving.run("add", async () => {
    actionError.value = "";
    notice.value = "";
    try {
      const r = await $fetch<{ added: number }>("/api/org/quickbooks/customers/create", { method: "POST", body: { orgId: props.orgId, unitIds: missing.value.slice(0, 200).map((u) => u.id) } });
      notice.value = r.added ? `${r.added} will be added to QuickBooks.` : "Those homes are already in line.";
      emit("changed");
    } catch (e) {
      actionError.value = errorOf(e);
    }
  });
}
const actionError = ref("");
const notice = ref("");

async function send(actions: Array<{ customerId: string; action: "confirm" | "ignore"; unitId?: string; memberId?: string }>, label: string, key: string) {
  await saving.run(key, async () => {
    actionError.value = "";
    notice.value = "";
    try {
      await $fetch("/api/org/quickbooks/customers/match", { method: "POST", body: { orgId: props.orgId, actions } });
      notice.value = label;
      await refresh();
      emit("changed");
    } catch (e) {
      actionError.value = errorOf(e);
    }
  });
}

const confirmSuggestion = (c: QboCustomer) =>
  send([{ customerId: c.id, action: "confirm", unitId: c.suggestion!.unitId, memberId: c.suggestion!.memberId! }], `${c.displayName} matched to unit ${c.suggestion!.unitNumber}.`, `suggested:${c.id}`);
const confirmChoice = (c: QboCustomer) => {
  const ch = choice.value[c.id];
  const u = ch ? unitOf(ch.unitId) : undefined;
  return send([{ customerId: c.id, action: "confirm", unitId: ch!.unitId, memberId: ch!.memberId }], `${c.displayName} matched to unit ${u?.unitNumber ?? ""}.`, `chosen:${c.id}`);
};
const ignore = (c: QboCustomer) => send([{ customerId: c.id, action: "ignore" }], `${c.displayName} ignored. Nothing is billed to them.`, `ignore:${c.id}`);
const confirmStrong = () =>
  send(
    strong.value.map((c) => ({ customerId: c.id, action: "confirm" as const, unitId: c.suggestion!.unitId, memberId: c.suggestion!.memberId! })),
    `${strong.value.length} customers matched.`,
    "bulk",
  );
const readyToConfirm = (c: QboCustomer) => !!choice.value[c.id]?.unitId && !!choice.value[c.id]?.memberId;
</script>

<template>
  <div :ref="saving.root" class="space-y-4" data-testid="qbo-matching">
    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading customers" /></div>
    <div v-else-if="error" class="ios-card">
      <AppEmptyState icon="lucide:users" title="Customers aren't available" :description="errorOf(error)" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
      </AppEmptyState>
    </div>
    <div v-else-if="!data" class="ios-card">
      <AppEmptyState icon="lucide:users" title="No customers yet" description="Connect QuickBooks and its customers appear here to match to your units." size="sm" />
    </div>
    <template v-else>
      <p class="text-sm t-text-muted">
        Say which unit and owner each QuickBooks customer bills. Until a customer is matched, its invoices wait and nothing reaches an owner.
        <template v-if="data.frozen"> QuickBooks is disconnected, so matching is kept as it was.</template>
        <template v-else-if="!canMatch"> You can read the matching; an admin or billing manager changes it.</template>
      </p>
      <p v-if="notice" role="status" class="text-sm text-success">{{ notice }}</p>
      <p v-if="actionError" role="alert" class="text-sm text-destructive">{{ actionError }}</p>

      <section class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="qbo-open">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="qbo-open" class="type-card t-text flex items-center gap-2">
            Waiting on you
            <span v-if="open.length" class="rounded-md px-2 py-0.5 text-xs font-medium bg-warning/15 text-warning" data-testid="qbo-open-count">{{ open.length }}</span>
          </h3>
          <AppButton v-if="editable && strong.length > 1" size="sm" variant="outline" :saving="saving.is('bulk')" data-testid="qbo-confirm-strong" @click="confirmStrong">
            Confirm {{ strong.length }} strong matches
          </AppButton>
        </div>
        <p v-if="!open.length" class="text-sm t-text-muted">Every customer is matched or ignored.</p>
        <ul v-else class="divide-y rounded-xl border">
          <li v-for="c in open" :key="c.id" class="p-3 sm:p-4 space-y-3" :data-customer="c.id">
            <div class="min-w-0">
              <p class="font-medium t-text truncate">{{ c.displayName }}</p>
              <p v-if="c.suggestion" class="text-sm t-text-muted">
                Suggested: <span class="t-text">{{ matchLabel(c.suggestion.unitNumber, c.suggestion.memberName) }}</span>
                <span class="text-xs"> · {{ c.suggestion.reason === "unit_number" ? "unit number in the name" : c.suggestion.reason === "address" ? "address" : "owner's name" }}</span>
              </p>
              <p v-else class="text-sm t-text-muted">No suggestion.</p>
            </div>
            <div v-if="editable" class="space-y-3">
              <div class="flex flex-wrap gap-2">
                <AppButton v-if="c.suggestion?.memberId" size="sm" :saving="saving.is(`suggested:${c.id}`)" @click="confirmSuggestion(c)">Confirm</AppButton>
                <AppButton size="sm" variant="ghost" :saving="saving.is(`ignore:${c.id}`)" @click="ignore(c)">Ignore</AppButton>
              </div>
              <div class="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <div class="space-y-1">
                  <Label :for="`unit-${c.id}`" class="text-xs">{{ c.suggestion ? "Or choose a unit" : "Choose a unit" }}</Label>
                  <select :id="`unit-${c.id}`" :value="choice[c.id]?.unitId ?? ''" class="w-full px-3 py-2 border rounded-md bg-background text-sm" @change="pickUnit(c, ($event.target as HTMLSelectElement).value)">
                    <option value="">Unit…</option>
                    <option v-for="u in data.units" :key="u.id" :value="u.id">Unit {{ u.unitNumber }}</option>
                  </select>
                </div>
                <div class="space-y-1">
                  <Label :for="`member-${c.id}`" class="text-xs">Billed to</Label>
                  <select :id="`member-${c.id}`" :value="choice[c.id]?.memberId ?? ''" :disabled="!choice[c.id]?.unitId" class="w-full px-3 py-2 border rounded-md bg-background text-sm" @change="pickMember(c, ($event.target as HTMLSelectElement).value)">
                    <option value="">Owner…</option>
                    <option v-for="o in unitOf(choice[c.id]?.unitId ?? '')?.owners ?? []" :key="o.memberId" :value="o.memberId">{{ o.name }}</option>
                  </select>
                </div>
                <AppButton size="sm" variant="outline" :saving="saving.is(`chosen:${c.id}`)" :disabled="!readyToConfirm(c)" @click="confirmChoice(c)">Confirm</AppButton>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <section v-if="done.length" class="ios-card p-4 sm:p-6 space-y-3" aria-labelledby="qbo-done">
        <h3 id="qbo-done" class="type-card t-text">Matched and ignored</h3>
        <ul class="divide-y rounded-xl border">
          <li v-for="c in done" :key="c.id" class="p-3 flex flex-wrap items-center justify-between gap-2" :data-customer="c.id">
            <div class="min-w-0">
              <p class="font-medium t-text truncate">{{ c.displayName }}</p>
              <p class="text-sm t-text-muted">{{ c.status === "ignored" ? "Ignored" : matchLabel(c.unitNumber, c.memberName) }}<template v-if="c.needsBackfill"> · copying its invoices next sync</template></p>
            </div>
            <AppButton v-if="editable && c.status === 'confirmed'" size="sm" variant="ghost" :saving="saving.is(`ignore:${c.id}`)" @click="ignore(c)">Ignore</AppButton>
          </li>
        </ul>
      </section>

      <section v-if="canAdd && editable && missing.length" class="rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2" data-testid="qbo-add-homes">
        <p class="text-sm">{{ missing.length }} {{ missing.length === 1 ? "home has" : "homes have" }} no QuickBooks customer.</p>
        <AppButton size="sm" variant="outline" :saving="saving.is('add')" @click="addMissing">Add to QuickBooks</AppButton>
      </section>
    </template>
  </div>
</template>
