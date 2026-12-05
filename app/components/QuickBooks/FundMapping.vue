<!--
  FundMapping — QuickBooks classes and items to funds (docs/spec-quickbooks.md
  §6, Decided 4). A class wins over an item; anything unmapped lands in
  Operating and is counted as unmapped. Admin only to change; everyone who may
  read the status sees it as text. A change applies to invoices copied from then
  on: copies already made are not moved.
-->
<script setup lang="ts">
import { REQUEST_TYPES, errorOf, isNotConnected, qboOff, type QboFundRow, type QboFundsAnswer } from "./quickbooks";

const props = defineProps<{ orgId: string }>();
const emit = defineEmits<{ changed: [] }>();

const { data, status, error, refresh } = await useAsyncData<QboFundsAnswer | null>(
  () => `qbo-funds-${props.orgId}`,
  async () => {
    try {
      return await $fetch<QboFundsAnswer>("/api/org/quickbooks/funds", { query: { orgId: props.orgId } });
    } catch (e) {
      if (qboOff(e) || isNotConnected(e)) return null;
      throw e;
    }
  },
  { server: false, watch: [() => props.orgId], default: () => null },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const canEdit = computed(() => data.value?.canEdit === true);

const draft = ref<Record<string, { fundId: string; requestType: string }>>({});
const rt = (v: string | null) => (v && v !== "other" ? v : "");
const key = (kind: "class" | "item", r: QboFundRow) => `${kind}:${r.qboId}`;
watch(
  data,
  (d) => {
    const next: Record<string, { fundId: string; requestType: string }> = {};
    for (const r of d?.classes ?? []) next[key("class", r)] = { fundId: r.fundId ?? "", requestType: "" };
    for (const r of d?.items ?? []) next[key("item", r)] = { fundId: r.fundId ?? "", requestType: rt(r.requestType) };
    draft.value = next;
  },
  { immediate: true },
);

const dirty = computed(() => {
  const out: Array<{ kind: "class" | "item"; qboId: string; fundId: string | null; requestType: string | null }> = [];
  const d = data.value;
  if (!d) return out;
  for (const kind of ["class", "item"] as const) {
    for (const r of kind === "class" ? d.classes : d.items) {
      const cur = draft.value[key(kind, r)];
      if (!cur) continue;
      if (cur.fundId !== (r.fundId ?? "") || (kind === "item" && cur.requestType !== rt(r.requestType))) {
        out.push({ kind, qboId: r.qboId, fundId: cur.fundId || null, requestType: kind === "item" ? cur.requestType || null : null });
      }
    }
  }
  return out;
});

const saving = ref(false);
const saveError = ref("");
const saved = ref("");
async function save() {
  if (saving.value || !dirty.value.length) return;
  saving.value = true;
  saveError.value = "";
  saved.value = "";
  try {
    await $fetch("/api/org/quickbooks/funds", { method: "PUT", body: { orgId: props.orgId, mappings: dirty.value } });
    saved.value = "Saved. New invoices from QuickBooks follow this; copies already made stay where they are.";
    await refresh();
    emit("changed");
  } catch (e) {
    saveError.value = errorOf(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-4" data-testid="qbo-funds">
    <div v-if="pending" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading fund mapping" /></div>
    <div v-else-if="error" class="ios-card">
      <AppEmptyState icon="lucide:piggy-bank" title="Fund mapping isn't available" :description="errorOf(error)" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
      </AppEmptyState>
    </div>
    <div v-else-if="!data" class="ios-card">
      <AppEmptyState icon="lucide:piggy-bank" title="Nothing to map yet" description="Connect QuickBooks and the first copy lists your classes and items here." size="sm" />
    </div>
    <template v-else>
      <p class="text-sm t-text-muted">
        Say which fund each QuickBooks class or item belongs to. A class wins over an item. Anything not mapped goes to Operating and is counted as unmapped.
        <template v-if="data.frozen"> QuickBooks is disconnected, so this is kept as it was.</template>
        <template v-else-if="!canEdit"> Only an admin can change it.</template>
      </p>

      <section v-for="group in [{ kind: 'class' as const, title: 'Classes', rows: data.classes }, { kind: 'item' as const, title: 'Items', rows: data.items }]" :key="group.kind" class="ios-card p-4 sm:p-6 space-y-3" :aria-labelledby="`qbo-map-${group.kind}`">
        <h3 :id="`qbo-map-${group.kind}`" class="type-card t-text">{{ group.title }}</h3>
        <p v-if="!group.rows.length" class="text-sm t-text-muted">None listed yet.</p>
        <ul v-else class="divide-y rounded-xl border">
          <li v-for="r in group.rows" :key="r.id" class="p-3 sm:p-4 space-y-2" :data-map="`${group.kind}-${r.qboId}`">
            <p class="font-medium t-text flex flex-wrap items-center gap-2">
              <span class="truncate">{{ r.name }}</span>
              <span v-if="!r.mapped" class="rounded-full px-2 py-0.5 text-xs font-medium bg-warning/15 text-warning">Not mapped</span>
            </p>
            <div class="grid gap-3 sm:grid-cols-2">
              <div v-if="canEdit" class="space-y-1">
                <Label :for="`fund-${group.kind}-${r.qboId}`">Fund</Label>
                <QuickBooksFundPicker :id="`fund-${group.kind}-${r.qboId}`" v-model="draft[key(group.kind, r)]!.fundId" :funds="data.funds" :disabled="saving" :label="`Fund for ${r.name}`" />
              </div>
              <p v-else class="text-sm t-text-muted">Fund: <span class="t-text">{{ r.fundName ?? "Operating" }}</span></p>
              <div v-if="group.kind === 'item' && canEdit" class="space-y-1">
                <Label :for="`type-${r.qboId}`">Charge type</Label>
                <select :id="`type-${r.qboId}`" v-model="draft[key('item', r)]!.requestType" :disabled="saving" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
                  <option v-for="t in REQUEST_TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
                </select>
              </div>
              <p v-else-if="group.kind === 'item'" class="text-sm t-text-muted">Charge type: <span class="t-text">{{ REQUEST_TYPES.find((t) => t.value === rt(r.requestType))?.label ?? "Other" }}</span></p>
            </div>
          </li>
        </ul>
      </section>

      <div v-if="canEdit" class="flex flex-wrap items-center gap-3">
        <AppButton :disabled="saving || !dirty.length" data-testid="qbo-funds-save" @click="save">
          <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Save{{ dirty.length ? ` (${dirty.length})` : "" }}
        </AppButton>
        <p v-if="saved" role="status" class="text-sm text-success">{{ saved }}</p>
        <p v-if="saveError" role="alert" class="text-sm text-destructive">{{ saveError }}</p>
      </div>
    </template>
  </div>
</template>
