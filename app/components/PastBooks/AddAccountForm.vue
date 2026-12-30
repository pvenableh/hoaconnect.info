<!--
  AddAccountForm — an account the community has statements of and no bank link.
  Past statements opens it in its own sheet; the upload sheet opens it under a
  file that names an account nobody has added (F29).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf } from "~/components/Bank/bank";
import type { PastAccount } from "./past-books";

const props = defineProps<{ orgId: string; initialMask?: string | null }>();
const emit = defineEmits<{ added: [account: PastAccount | null]; cancel: [] }>();

const name = ref("");
const mask = ref(props.initialMask ?? "");
const fund = ref("");
const saving = useSaving();
const addError = ref("");

async function addAccount() {
  if (!name.value.trim()) return;
  await saving.run(async () => {
    addError.value = "";
    try {
      const r = await $fetch<{ account: PastAccount }>("/api/org/past-books/accounts", { method: "POST", body: { orgId: props.orgId, name: name.value.trim(), mask: mask.value.trim(), fund: fund.value || null } });
      toast.success("Account added");
      emit("added", r?.account ?? null);
    } catch (e) {
      addError.value = errorOf(e);
    }
  });
}
</script>

<template>
  <form :ref="saving.root" class="space-y-3" data-testid="past-add-form" @submit.prevent="addAccount">
    <div class="space-y-1">
      <Label for="pa-name">Account name</Label>
      <AppInput id="pa-name" v-model="name" maxlength="120" placeholder="Operating checking" />
    </div>
    <div class="space-y-1">
      <Label for="pa-mask">Last four digits (optional)</Label>
      <AppInput id="pa-mask" v-model="mask" inputmode="numeric" maxlength="4" />
    </div>
    <div class="space-y-1">
      <Label for="pa-fund">Holds the fund</Label>
      <FundsFundSelect id="pa-fund" :org-id="orgId" :model-value="fund" @update:model-value="fund = $event" />
    </div>
    <p v-if="addError" role="alert" class="text-sm text-destructive">{{ addError }}</p>
    <div class="flex justify-end gap-2">
      <AppButton type="button" variant="outline" @click="emit('cancel')">Cancel</AppButton>
      <AppButton type="submit" :saving="saving.is()" :disabled="!name.trim()">Add Account</AppButton>
    </div>
  </form>
</template>
