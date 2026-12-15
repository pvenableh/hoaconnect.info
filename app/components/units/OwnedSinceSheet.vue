<!--
  UnitsOwnedSinceSheet — Owned Since (package PB.9b): the day an owner took
  over this home. Earlier history shows them nothing before it, and nothing at
  all while it is empty. Admins, the Treasurer and the Secretary (the route
  checks).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; unitLabel: string; owner: { assignmentId: string; name: string; startDate: string | null; endDate: string | null } | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: [] }>();

const startDate = ref("");
const saving = useSaving();
const problem = ref("");

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    startDate.value = props.owner?.startDate?.slice(0, 10) ?? "";
    problem.value = "";
  },
  { immediate: true },
);

async function save() {
  const owner = props.owner;
  if (!owner || !startDate.value) return;
  await saving.run(async () => {
    problem.value = "";
    try {
      await $fetch("/api/hoa/member-units/start", {
        method: "POST",
        body: { orgId: props.orgId, assignmentId: owner.assignmentId, startDate: startDate.value },
      });
      toast.success(`${owner.name}'s start date saved`);
      open.value = false;
      emit("done");
    } catch (e: any) {
      problem.value = failureReason(e, "That didn't go through. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Owned since" :detents="['medium', 'large']">
    <form v-if="owner" :ref="saving.root" class="space-y-4" novalidate data-testid="owned-since-sheet" @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="owned-since-day" class="type-label t-text-muted">Day {{ owner.name }} became an owner of {{ unitLabel }}</Label>
        <DateInput id="owned-since-day" v-model="startDate" />
      </div>
      <p class="text-sm t-text-muted">They see past years from this day on, and nothing before it.</p>
      <p v-if="problem" role="alert" class="text-sm text-destructive">{{ problem }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" :disabled="!startDate" data-testid="owned-since-save">
          Save
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
