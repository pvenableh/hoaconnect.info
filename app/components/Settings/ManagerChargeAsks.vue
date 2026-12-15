<!--
  SettingsManagerChargeAsks — one switch on Setup › Payments: may a property
  manager with the Projects grant ask to Move or Waive a charge
  (plan-payments-easy Decided 13, amended)? Off unless set. Saved on change by
  PATCH /api/org/money/charge-asks; the board approves every ask either way.
-->
<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import { managersMayAskCharges } from "#core/shared/money/charge-asks";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ organization: HoaOrganization }>();
const emit = defineEmits<{ updated: [organization: HoaOrganization] }>();

const on = ref(managersMayAskCharges(props.organization.modules));
const saving = useSaving();
watch(
  () => props.organization.modules,
  (m) => (on.value = managersMayAskCharges(m))
);

const save = (next: boolean) =>
  saving.run(
    async () => {
      try {
        const r = await $fetch<{ modules: Record<string, unknown> }>("/api/org/money/charge-asks", {
          method: "PATCH",
          body: { orgId: props.organization.id, managers_may_ask: next },
        });
        on.value = managersMayAskCharges(r.modules);
        emit("updated", { ...props.organization, modules: r.modules });
      } catch (e: any) {
        toast.error(failureReason(e, "Could not save that switch"));
      }
    },
    { choice: next }
  );
</script>

<template>
  <section class="space-y-2" aria-labelledby="payment-settings-charge-asks">
    <h2 id="payment-settings-charge-asks" class="type-meta px-4">Moving and waiving charges</h2>
    <div class="ios-card flex items-center justify-between gap-3 p-4">
      <Label for="managersMayAskCharges">Let property managers ask</Label>
      <AppSwitch id="managersMayAskCharges" :model-value="saving.choice('save', on)" :disabled="saving.is()" data-testid="manager-charge-asks-switch" @update:model-value="save" />
    </div>
    <p class="type-meta px-4">
      When on, a property manager with Projects may ask to move or waive a charge, and one who also has Invoices and payments gets the buttons on Who Owes. The board still approves every ask. When off, only the board and admins ask.
    </p>
  </section>
</template>
