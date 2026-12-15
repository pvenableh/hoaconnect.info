<!--
  BankPartySheet — whose payment a bank row is (docs/spec-bank-accounts.md §12).
  The unit or vendor is saved on the row; "Remember" also adds the bank's
  wording to its names, so the next payment like it is suggested.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate, money, type BankRow } from "./bank";

const props = defineProps<{ open: boolean; orgId: string; row: BankRow | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const choice = ref("");
const remember = ref(true);
const choices = ref<Array<{ value: string; label: string }>>([]);
const saving = useSaving();
watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    const now = props.row?.party;
    choice.value = now ? `${now.kind}:${now.id}` : "";
    remember.value = true;
    try {
      choices.value = (await $fetch<{ choices?: typeof choices.value }>("/api/org/payment-names", { query: { orgId: props.orgId, choices: 1 } })).choices ?? [];
    } catch (e) {
      toast.error(errorOf(e));
    }
  },
);

async function save() {
  const row = props.row;
  if (!choice.value || !row) return;
  await saving.run(async () => {
    const at = choice.value.indexOf(":");
    try {
      const r = await $fetch<{ party: { label: string } | null; remembered: string | null }>(`/api/org/bank/transactions/${encodeURIComponent(row.id)}/party`, {
        method: "POST",
        body: { orgId: props.orgId, [choice.value.slice(0, at)]: choice.value.slice(at + 1), remember: !!row.payee && remember.value },
      });
      toast.success(r.remembered ? `${r.party?.label}: "${r.remembered}" remembered` : `Saved as ${r.party?.label}`);
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Whose payment is this?" description="This labels the row. It doesn't record a payment or change a balance." size="sm">
    <form id="bank-party-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <div v-if="row" class="space-y-0.5">
        <p class="text-sm t-text break-words">{{ row.name ?? row.merchant ?? "Transaction" }}</p>
        <p class="text-xs t-text-muted tabular-nums">{{ fdate(row.date) }} · {{ money(Math.abs(row.amount ?? 0)) }} {{ (row.amount ?? 0) < 0 ? "out" : "in" }}</p>
      </div>
      <div class="grid gap-1.5">
        <Label for="bank-party">Unit or vendor</Label>
        <AppCombobox id="bank-party" v-model="choice" :options="choices" placeholder="Choose a unit or vendor" empty-text="No unit or vendor matches." />
      </div>
      <label v-if="row?.payee" class="flex items-center justify-between gap-3 text-sm t-text">
        <span>Remember "{{ row.payee }}"<span class="block text-xs t-text-muted">Suggest this unit or vendor next time.</span></span>
        <AppSwitch v-model="remember" data-testid="bank-party-remember" />
      </label>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="bank-party-form" :saving="saving.is()" :disabled="!choice">Save</AppButton>
    </template>
  </AppBottomSheet>
</template>
