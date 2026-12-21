<!--
  FundsFundCloseOut — record what the board decided for the money left in a
  finished special assessment (718.116(10)). It moves and credits nothing.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; fund: { id: string; name: string; balance: number } | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ saved: [] }>();

const form = ref({ kind: "return", decidedOn: "", meeting: "" });
const saving = useSaving();
const error = ref("");
watch(open, (isOpen) => {
  if (!isOpen) return;
  form.value = { kind: "return", decidedOn: "", meeting: "" };
  error.value = "";
});

const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" });

async function save() {
  if (!props.fund || !form.value.decidedOn) return;
  await saving.run(async () => {
    error.value = "";
    try {
      await $fetch("/api/org/funds/close-out", {
        method: "POST",
        body: { orgId: props.orgId, fundId: props.fund!.id, kind: form.value.kind, decided_on: form.value.decidedOn, meeting: form.value.meeting.trim() || null },
      });
      toast.success("Decision recorded");
      open.value = false;
      emit("saved");
    } catch (e) {
      error.value = failureReason(e, "That didn't save.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Close Out Surplus" size="sm">
    <form v-if="fund" :ref="saving.root" class="space-y-4" novalidate data-testid="close-out-form" @submit.prevent="save">
      <p class="text-sm t-text-muted">
        {{ money(fund.balance) }} is left in {{ fund.name }}. Record the board's decision; then return the money at your bank or give owners the credit.
      </p>
      <div class="space-y-1.5">
        <Label for="co-kind">What is left is</Label>
        <select id="co-kind" v-model="form.kind" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="return">Returned to owners</option>
          <option value="credit">Credited to future assessments</option>
        </select>
      </div>
      <div class="space-y-1.5">
        <Label for="co-date">Date decided</Label>
        <DateInput id="co-date" v-model="form.decidedOn" />
      </div>
      <div class="space-y-1.5">
        <Label for="co-meeting">Meeting (optional)</Label>
        <AppInput id="co-meeting" v-model="form.meeting" maxlength="200" />
      </div>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" :disabled="!form.decidedOn">Record</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
