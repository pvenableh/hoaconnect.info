<!--
  BankPaymentNameSheet — one change to a name on payments
  (docs/spec-bank-accounts.md §12): add it, say it changed, fix a typo, edit its
  details or say it is no longer used. "Name changed" and "fix a typo" are
  separate so a correction never looks like history, nor history a correction.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, type PaymentName } from "./bank";

type Mode = "add" | "change" | "correct" | "end" | "details";
const props = withDefaults(defineProps<{ open: boolean; orgId: string; unitId?: string | null; mode: Mode; name?: PaymentName | null }>(), { unitId: null, name: null });
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const text = ref("");
const day = ref<string | null>(null);
const holdsTitle = ref(false);
const party = ref("");
const choices = ref<Array<{ value: string; label: string }>>([]);
const saving = useSaving();

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    text.value = props.mode === "correct" ? (props.name?.name ?? "") : "";
    day.value = props.mode === "details" ? (props.name?.start_date ?? null) : props.mode === "add" ? null : today();
    holdsTitle.value = props.name?.holds_title ?? false;
    if (props.mode === "add") holdsTitle.value = false;
    party.value = "";
    if (props.mode !== "add" || props.unitId) return;
    try {
      choices.value = (await $fetch<{ choices?: typeof choices.value }>("/api/org/payment-names", { query: { orgId: props.orgId, choices: 1 } })).choices ?? [];
    } catch (e) {
      toast.error(errorOf(e));
    }
  },
);

const COPY: Record<Mode, { title: string; description: string; save: string; done: string }> = {
  add: { title: "Add a name", description: "As it appears on the bank statement.", save: "Add", done: "Name added" },
  change: { title: "Name changed", description: "The old name stays in the history, and past payments stay where they are.", save: "Save", done: "New name added" },
  correct: { title: "Fix a typo", description: "Corrects the name in place. If the name itself changed, use Name Changed.", save: "Save", done: "Name fixed" },
  details: { title: "Edit details", description: "", save: "Save", done: "Details saved" },
  end: { title: "No longer used", description: "It stays in the history, and past payments stay where they are.", save: "End", done: "Name ended" },
};
const copy = computed(() => COPY[props.mode]);
const asksName = computed(() => props.mode === "add" || props.mode === "change" || props.mode === "correct");
const isUnit = computed(() => !!props.unitId || (props.mode === "add" ? party.value.startsWith("unit:") : props.name?.party?.kind === "unit"));
const asksTitle = computed(() => isUnit.value && (props.mode === "add" || props.mode === "details"));
const dayLabel = computed(() => ({ add: "In use since", details: "In use since", change: "Changed on", end: "Last day used", correct: "" })[props.mode]);
const dayOptional = computed(() => props.mode === "add" || props.mode === "details");
const canSave = computed(
  () => (!asksName.value || !!text.value.trim()) && (dayOptional.value || props.mode === "correct" || !!day.value) && (props.mode !== "add" || !!props.unitId || !!party.value),
);

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    try {
      if (props.mode === "add") {
        const [kind, id] = props.unitId ? ["unit", props.unitId] : [party.value.slice(0, party.value.indexOf(":")), party.value.slice(party.value.indexOf(":") + 1)];
        await $fetch("/api/org/payment-names", { method: "POST", body: { orgId: props.orgId, [kind]: id, name: text.value, holds_title: isUnit.value && holdsTitle.value, start_date: day.value || null } });
      } else {
        const body = {
          change: { name: text.value, on: day.value },
          correct: { name: text.value },
          end: { on: day.value },
          details: { start_date: day.value || null, ...(isUnit.value ? { holds_title: holdsTitle.value } : {}) },
        }[props.mode];
        await $fetch(`/api/org/payment-names/${encodeURIComponent(props.name!.id)}`, { method: "PATCH", body: { orgId: props.orgId, action: props.mode, ...body } });
      }
      toast.success(copy.value.done);
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="copy.title" :description="copy.description || undefined" size="sm">
    <form id="payment-name-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <p v-if="name && mode !== 'add' && mode !== 'correct'" class="text-sm t-text break-words">{{ name.name }}</p>
      <div v-if="mode === 'add' && !unitId" class="grid gap-1.5">
        <Label for="payment-name-party">Unit or vendor</Label>
        <AppCombobox id="payment-name-party" v-model="party" :options="choices" placeholder="Choose a unit or vendor" empty-text="No unit or vendor matches." />
      </div>
      <div v-if="asksName" class="grid gap-1.5">
        <Label for="payment-name-text">{{ mode === "change" ? "New name" : "Name" }}</Label>
        <AppInput id="payment-name-text" v-model="text" maxlength="200" autocomplete="off" />
      </div>
      <label v-if="asksTitle" class="flex items-center justify-between gap-3 text-sm t-text">
        <span>Holds title to the unit<span class="block text-xs t-text-muted">A record only. It doesn't change who can vote or sign in.</span></span>
        <AppSwitch v-model="holdsTitle" data-testid="payment-name-title" />
      </label>
      <div v-if="dayLabel" class="grid gap-1.5">
        <Label for="payment-name-day">{{ dayLabel }} <span v-if="dayOptional" class="t-text-muted">(optional)</span></Label>
        <DateInput id="payment-name-day" v-model="day" />
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="payment-name-form" :saving="saving.is()" :disabled="!canSave">{{ copy.save }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
