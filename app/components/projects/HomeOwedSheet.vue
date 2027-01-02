<!--
  HomeOwedSheet — what each home still owes on a project, typed from the
  community's own records (docs/plan-nested-projects.md §4.6). One day for all
  of them; payments after it come off by themselves. Changes no balance.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { HomeStanding } from "#core/shared/projects/home-owed";

const props = defineProps<{ projectId: string; orgId: string; homes: HomeStanding[] }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ saved: [] }>();

const saving = useSaving();
const on = ref("");
const typed = reactive<Record<string, string | number>>({});
/** Opens with what is owed today: the recorded amounts, less what was paid since. */
watch(open, (is) => {
  if (!is) return;
  on.value = new Date().toLocaleDateString("en-CA");
  for (const h of props.homes) typed[h.unitId] = h.owed ? (h.owed / 100).toFixed(2) : "";
});

async function save() {
  await saving.run("save", async () => {
    try {
      await $fetch(`/api/org/projects/${props.projectId}/home-owed`, {
        method: "PUT",
        body: { orgId: props.orgId, on: on.value, homes: props.homes.map((h) => ({ unitId: h.unitId, owed: String(typed[h.unitId] ?? "").trim() || null })) },
      });
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save that. Try again."));
      return;
    }
    toast.success("Saved");
    emit("saved");
    open.value = false;
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="What Homes Owe">
    <form :ref="saving.root" class="space-y-4" @submit.prevent="save">
      <p class="text-sm t-text-muted">Enter what each home still owes for this project. Leave a home empty if it owes nothing. This changes no one's balance.</p>
      <div>
        <label for="owed-on" class="mb-1 block text-sm font-medium t-text-secondary">Owed as of</label>
        <DateInput id="owed-on" v-model="on" />
        <p class="mt-1 text-xs t-text-muted">Payments after this day come off by themselves.</p>
      </div>
      <ul class="space-y-2">
        <li v-for="h in homes" :key="h.unitId" class="flex items-center gap-3">
          <label :for="`owed-${h.unitId}`" class="min-w-0 flex-1 text-sm t-text-secondary">{{ h.label }}</label>
          <AppInput :id="`owed-${h.unitId}`" v-model="typed[h.unitId]" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" class="w-36" />
        </li>
      </ul>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" size="sm" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" size="sm" :saving="saving.is('save')" :disabled="!on">Save</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
