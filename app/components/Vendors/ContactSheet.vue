<!--
  VendorsContactSheet — add or change a person at a vendor (docs/spec-vendor-history.md).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { VendorContact } from "#core/shared/vendors/history";

const props = defineProps<{ open: boolean; orgId: string; vendorId: string; contact: VendorContact | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });
const { confirm } = useConfirm();
const saving = useSaving();

const blank = () => ({ name: props.contact?.name ?? "", role: props.contact?.role ?? "", phone: props.contact?.phone ?? "", email: props.contact?.email ?? "", note: props.contact?.note ?? "" });
const form = ref(blank());
watch(() => props.open, (o) => o && (form.value = blank()));
const base = computed(() => `/api/org/vendors/${encodeURIComponent(props.vendorId)}/contacts`);

async function save() {
  await saving.run(async () => {
    try {
      await $fetch(base.value, { method: "POST", body: { orgId: props.orgId, contactId: props.contact?.id, ...form.value } });
      toast.success(props.contact ? "Saved" : "Person added");
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save. Try again."));
    }
  });
}
async function remove() {
  const c = props.contact;
  if (!c || !(await confirm({ title: `Remove ${c.name}?`, body: "Their details are deleted from this vendor.", confirmLabel: "Remove", destructive: true }))) return;
  await saving.run("remove", async () => {
    try {
      await $fetch(`${base.value}/${encodeURIComponent(c.id)}`, { method: "DELETE", query: { orgId: props.orgId } });
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't remove them. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="contact ? 'Change Person' : 'Add Person'" description="Someone to call at this vendor." size="sm">
    <form id="vendor-contact-form" :ref="saving.root" class="ui-kit grid gap-4 py-4" @submit.prevent="save">
      <div class="grid gap-1.5"><Label for="vc-name">Name</Label><AppInput id="vc-name" v-model="form.name" maxlength="120" required data-testid="contact-name" /></div>
      <div class="grid gap-1.5"><Label for="vc-role">What they do there</Label><AppInput id="vc-role" v-model="form.role" maxlength="120" placeholder="Office manager" /></div>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="grid gap-1.5"><Label for="vc-phone">Phone</Label><AppInput id="vc-phone" v-model="form.phone" type="tel" maxlength="60" /></div>
        <div class="grid gap-1.5"><Label for="vc-email">Email</Label><AppInput id="vc-email" v-model="form.email" type="email" maxlength="200" /></div>
      </div>
      <div class="grid gap-1.5"><Label for="vc-note">Note</Label><AppInput id="vc-note" v-model="form.note" maxlength="300" placeholder="Best reached in the morning" /></div>
      <AppButton v-if="contact" type="button" variant="ghost" class="text-destructive justify-self-start" :saving="saving.is('remove')" saving-label="Removing…" data-testid="contact-remove" @click="remove">Remove Person</AppButton>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="vendor-contact-form" :saving="saving.is()" data-testid="contact-save">{{ contact ? "Save" : "Add Person" }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
