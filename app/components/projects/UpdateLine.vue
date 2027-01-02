<!--
  UpdateLine: the one quiet line at the top of a project, when there is news
  residents would want (docs/plan-contract-to-project.md §6.6). Write the Update
  or Not Now; either is stored, and that moment is not asked again.
-->
<script setup lang="ts">
import { ref, watch } from "vue";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { UpdateMoment } from "#core/shared/projects/updates";
import { useProjectUpdate } from "./project-update";

const props = defineProps<{
  /** The project on the page; a reload of it looks again. */
  project: { id: string | number; member_visible?: boolean | null; status?: string | null };
}>();

const { may, orgId, ask, write } = useProjectUpdate();
const moment = ref<UpdateMoment | null>(null);
const saving = useSaving();

watch(
  () => [props.project, may.value, orgId.value] as const,
  async () => {
    const id = String(props.project.id);
    if (moment.value && (!props.project.member_visible || !may.value)) moment.value = null;
    if (!may.value || !orgId.value || !props.project.member_visible || props.project.status === "archived") return;
    const found = await ask(id).catch(() => null);
    if (id === String(props.project.id)) moment.value = found;
  },
  { immediate: !import.meta.server },
);

async function writeIt() {
  const m = moment.value;
  if (!m) return;
  await saving.run("write", async () => {
    try {
      await write(String(props.project.id), m);
      moment.value = null;
    } catch (e) {
      toast.error(failureReason(e, "The draft didn't save"));
    }
  });
}

async function notNow() {
  const m = moment.value;
  if (!m) return;
  await saving.run("no", async () => {
    try {
      await ask(String(props.project.id), { answer: m.key });
      moment.value = null;
    } catch (e) {
      toast.error(failureReason(e, "That didn't save. Try again."));
    }
  });
}
</script>

<template>
  <div v-if="moment" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm" data-testid="project-update-line">
    <p class="min-w-0 t-text-secondary">
      <Icon name="lucide:megaphone" class="w-4 h-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />{{ moment.question }}
    </p>
    <div class="flex gap-1">
      <AppButton variant="ghost" size="sm" class="min-h-[44px] sm:min-h-0" :saving="saving.is('write')" saving-label="Writing…" :disabled="saving.is('no')" data-testid="project-update-write" @click="writeIt">Write the Update</AppButton>
      <AppButton variant="ghost" size="sm" class="min-h-[44px] sm:min-h-0" :saving="saving.is('no')" :disabled="saving.is('write')" data-testid="project-update-no" @click="notNow">Not Now</AppButton>
    </div>
  </div>
</template>
