<!--
  PayToSheet — where members send an offline payment (spec §6.1): one account's
  Zelle, check and bill pay details, the funds that use it, and the bank's own
  Zelle code. Admin only.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import type { PayToView, WaysSettings } from "./ways-settings";

const props = defineProps<{ open: boolean; orgId: string; settings: WaysSettings; account: PayToView | null }>();
const emit = defineEmits<{ "update:open": [open: boolean]; saved: [] }>();

const saving = useSaving();
const blank = () => ({
  name: "", bankAccount: "", zelleAddress: "", zelleName: "", checkPayee: "", checkAddress: "", checkDropbox: "", billPayReference: "", memo: "", isDefault: false, fundIds: [] as string[],
});
const form = ref(blank());
const file = ref<File | null>(null);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    const a = props.account;
    file.value = null;
    form.value = a
      ? {
          name: a.name ?? "", bankAccount: a.bank_account ?? "", zelleAddress: a.zelle_address ?? "", zelleName: a.zelle_name ?? "",
          checkPayee: a.check_payee ?? "", checkAddress: a.check_address ?? "", checkDropbox: a.check_dropbox ?? "",
          billPayReference: a.bill_pay_reference ?? "", memo: a.memo ?? "", isDefault: !!a.is_default,
          fundIds: props.settings.funds.filter((f) => f.payTo === a.id).map((f) => f.id),
        }
      : { ...blank(), name: props.settings.payTo.length ? "" : "Operating account" };
  },
  { immediate: true },
);

/** A second account exists only for a fund with its own bank account; with one account no fund picker shows. */
const showFunds = computed(() => props.settings.payTo.filter((a) => a.status !== "archived").length + (props.account ? 0 : 1) > 1);

function pickBank() {
  const b = props.settings.bankAccounts?.find((x) => x.id === form.value.bankAccount);
  if (b && !form.value.name) form.value.name = b.name;
}

async function save() {
  await saving.run(async () => {
    try {
      const { fundIds, bankAccount, isDefault, ...rest } = form.value;
      const body = {
        orgId: props.orgId,
        ...rest,
        ...(props.settings.bankAccounts ? { bankAccount: bankAccount || null } : {}),
        ...(isDefault ? { isDefault: true } : {}),
        // A change sends the whole list, so an unticked fund goes back to the default account.
        ...(showFunds.value && (props.account || fundIds.length) ? { fundIds } : {}),
      };
      const saved = props.account
        ? await $fetch<{ id: string }>(`/api/org/money/pay-to/${props.account.id}`, { method: "PATCH", body })
        : await $fetch<{ id: string }>("/api/org/money/pay-to", { method: "POST", body });
      if (file.value) {
        const data = new FormData();
        data.append("file", file.value);
        await $fetch(`/api/org/money/pay-to/${saved.id}/qr`, { method: "POST", query: { orgId: props.orgId }, body: data });
      }
      emit("saved");
      emit("update:open", false);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't save the account"));
    }
  });
}

async function archive() {
  await saving.run(async () => {
    try {
      await $fetch(`/api/org/money/pay-to/${props.account!.id}`, { method: "PATCH", body: { orgId: props.orgId, status: "archived" } });
      emit("saved");
      emit("update:open", false);
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't remove the account"));
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" :title="account ? 'Edit Account' : 'Add Account'" size="md" @update:open="(v: boolean) => emit('update:open', v)">
    <form :ref="saving.root" class="space-y-4" data-testid="pay-to-sheet" @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="payToName">Name (only staff see it)</Label>
        <AppInput id="payToName" v-model="form.name" maxlength="80" placeholder="Operating account" />
      </div>
      <div v-if="settings.bankAccounts" class="space-y-1.5">
        <Label for="payToBank">Bank account in your feed</Label>
        <select id="payToBank" v-model="form.bankAccount" class="w-full h-10 rounded-md border bg-transparent px-3" @change="pickBank">
          <option value="">None</option>
          <option v-for="b in settings.bankAccounts" :key="b.id" :value="b.id">{{ b.name }}{{ b.mask ? ` ••${b.mask}` : "" }}</option>
        </select>
      </div>

      <fieldset class="space-y-3">
        <legend class="font-medium">Zelle</legend>
        <div class="space-y-1.5"><Label for="zelleAddress">Email or phone your bank shows</Label><AppInput id="zelleAddress" v-model="form.zelleAddress" maxlength="120" /></div>
        <div class="space-y-1.5"><Label for="zelleName">Name on the account</Label><AppInput id="zelleName" v-model="form.zelleName" maxlength="120" /><GuideHint id="zelle-name" /></div>
        <div class="space-y-1.5">
          <Label for="zelleQr">Zelle code picture from your bank (optional)</Label>
          <input id="zelleQr" type="file" accept="image/png,image/jpeg" class="text-sm" @change="(e) => (file = (e.target as HTMLInputElement).files?.[0] ?? null)" />
          <p class="type-meta">Find it in your bank's app. A code made with a generator is not a Zelle code.</p>
          <GuideHint id="zelle-qr" />
        </div>
      </fieldset>

      <fieldset class="space-y-3">
        <legend class="font-medium">Checks and bank bill pay</legend>
        <div class="space-y-1.5"><Label for="checkPayee">Make checks out to</Label><AppInput id="checkPayee" v-model="form.checkPayee" maxlength="120" /></div>
        <div class="space-y-1.5"><Label for="checkAddress">Mailing address</Label><AppTextarea id="checkAddress" v-model="form.checkAddress" rows="3" maxlength="300" /></div>
        <div class="space-y-1.5"><Label for="checkDropbox">Or a drop box</Label><AppInput id="checkDropbox" v-model="form.checkDropbox" maxlength="200" placeholder="Slot by the front desk" /></div>
        <div class="space-y-1.5"><Label for="billRef">Account reference for bill pay</Label><AppInput id="billRef" v-model="form.billPayReference" maxlength="80" /></div>
      </fieldset>

      <div class="space-y-1.5">
        <Label for="memo">What to write in the memo</Label>
        <AppInput id="memo" v-model="form.memo" maxlength="80" placeholder="Unit {unit}" />
        <p class="type-meta">{unit} becomes the member's unit number.</p>
      </div>

      <fieldset v-if="showFunds" class="space-y-2">
        <legend class="font-medium">Funds that use this account</legend>
        <GuideHint id="pay-to-fund" />
        <label v-for="f in settings.funds" :key="f.id" class="flex items-center gap-2 text-sm">
          <input v-model="form.fundIds" type="checkbox" :value="f.id" />{{ f.name }}
        </label>
      </fieldset>
      <label v-if="account && !account.is_default" class="flex items-center gap-2 text-sm">
        <input v-model="form.isDefault" type="checkbox" />Use for every fund without its own account
      </label>

      <div class="flex justify-between gap-2">
        <AppButton v-if="account && !account.is_default" type="button" variant="ghost" :disabled="saving.active.value" @click="archive">Remove Account</AppButton>
        <span v-else />
        <AppButton type="submit" :saving="saving.active.value" saving-label="Saving…">Save</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
