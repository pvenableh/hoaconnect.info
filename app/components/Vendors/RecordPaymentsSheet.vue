<!--
  VendorsRecordPaymentsSheet — tick the payments made under a contract or
  proposal (docs/spec-vendor-history.md). Only this vendor's payments are
  listed. Ticking changes no figure and no label in Finances.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { money } from "~/components/Finances/money";
import { failureReason } from "#core/shared/failure-reason";
import { formatDay } from "#core/shared/ledger/entries";
import { totalsOf, type VendorPayment, type VendorRecord } from "#core/shared/vendors/history";

const props = defineProps<{ open: boolean; orgId: string; vendorId: string; record: VendorRecord | null; payments: readonly VendorPayment[]; records: readonly VendorRecord[] }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });
const saving = useSaving();
const picked = ref<string[]>([]);
watch(() => props.open, (o) => o && (picked.value = [...(props.record?.payments ?? [])]));

const total = computed(() => totalsOf(props.payments.filter((p) => picked.value.includes(p.id))));
const elsewhere = (p: VendorPayment) => props.records.find((r) => r.id !== props.record?.id && r.payments.includes(p.id))?.title ?? null;

async function save() {
  const r = props.record;
  if (!r) return;
  await saving.run(async () => {
    try {
      await $fetch(`/api/org/vendors/${encodeURIComponent(props.vendorId)}/records/${encodeURIComponent(r.id)}/payments`, { method: "POST", body: { orgId: props.orgId, payments: picked.value } });
      toast.success("Payments saved");
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Connect Payments" :description="record ? `Tick the payments made for ${record.title}.` : ''" size="md">
    <form id="vendor-payments-form" :ref="saving.root" class="ui-kit py-4" @submit.prevent="save">
      <ul class="divide-y">
        <li v-for="p in payments" :key="p.id">
          <label class="flex min-h-11 items-center gap-3 py-2 text-sm">
            <input v-model="picked" type="checkbox" :value="p.id" class="size-4 shrink-0" data-testid="payment-pick">
            <span class="min-w-0 flex-1">
              <span class="block">{{ formatDay(p.date) }}<template v-if="p.amount < 0"> · from them</template></span>
              <span class="type-meta block truncate">{{ p.name }}<template v-if="elsewhere(p)"> · also on {{ elsewhere(p) }}</template></span>
            </span>
            <span class="tabular-nums">{{ money(Math.abs(p.amount)) }}</span>
          </label>
        </li>
      </ul>
    </form>
    <template #footer>
      <p class="type-meta mr-auto tabular-nums" aria-live="polite">{{ picked.length }} ticked<template v-if="total.paid">, {{ money(total.paid) }} paid</template><template v-if="total.received">, {{ money(total.received) }} received</template></p>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="vendor-payments-form" :saving="saving.is()" data-testid="payments-save">Save</AppButton>
    </template>
  </AppBottomSheet>
</template>
