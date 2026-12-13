<!--
  PaymentFineSheet — Add a Fine from a violation request (docs/spec-payments-desk.md
  §6.2, D-27). Posts to /api/org/money/fines, which bills the home's owner.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";

const props = defineProps<{ open: boolean; orgId: string | null; requestId: string; requestTitle?: string | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [] }>();

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
const blank = () => ({
  amount: null as number | null,
  title: `Fine: ${props.requestTitle?.trim() || "Violation"}`.slice(0, 255),
  due_date: inDays(30),
  fund: "",
  noticeGiven: false,
});
const form = ref(blank());
/** One per opening: posting it twice makes one fine. */
const clientKey = ref(crypto.randomUUID());
const saving = ref(false);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.value = blank();
    clientKey.value = crypto.randomUUID();
  },
  { immediate: true },
);

const canSave = computed(() => (form.value.amount || 0) > 0 && !!form.value.title.trim() && !!form.value.due_date && form.value.noticeGiven);

async function save() {
  if (!canSave.value || saving.value || !props.orgId) return;
  saving.value = true;
  try {
    await $fetch("/api/org/money/fines", {
      method: "POST",
      body: {
        orgId: props.orgId,
        requestId: props.requestId,
        clientKey: clientKey.value,
        amount: form.value.amount,
        title: form.value.title.trim(),
        due_date: form.value.due_date,
        fund: form.value.fund || null,
        noticeGiven: true,
      },
    });
    toast.success("Fine added");
    emit("saved");
    emit("update:open", false);
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Could not add the fine");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet :open="open" title="Add a Fine" size="md" :persistent="saving" @update:open="emit('update:open', $event)">
    <form id="fine-form" class="space-y-4 p-1" novalidate data-testid="fine-form" @submit.prevent="save">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="space-y-1.5">
          <Label for="fine-amount">Amount</Label>
          <div class="relative">
            <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
            <AppInput id="fine-amount" v-model.number="form.amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" class="pl-7" />
          </div>
        </div>
        <div class="space-y-1.5">
          <Label for="fine-due">Due date</Label>
          <DateInput id="fine-due" v-model="form.due_date" />
        </div>
        <div class="space-y-1.5 sm:col-span-2">
          <Label for="fine-title">Title</Label>
          <AppInput id="fine-title" v-model="form.title" />
        </div>
        <div class="space-y-1.5 sm:col-span-2">
          <Label>Fund</Label>
          <FundsFundSelect v-model="form.fund" :org-id="orgId" />
        </div>
      </div>
      <label class="flex min-h-11 items-start gap-3 text-sm">
        <input v-model="form.noticeGiven" type="checkbox" class="mt-1" data-testid="fine-notice" />
        <span>The owner was given the notice and the chance to be heard that our rules require</span>
      </label>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" :disabled="saving" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton type="submit" form="fine-form" :disabled="!canSave || saving" data-testid="fine-submit">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        Add Fine
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
