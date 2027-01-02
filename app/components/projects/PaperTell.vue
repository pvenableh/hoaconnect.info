<!--
  PaperTell: Tell Residents on the paper wizard's finish screen
  (docs/plan-contract-to-project.md §6.6). Drawn only for whoever may send a
  notice, and for a project residents can see. The press saves a draft and
  opens it in the composer; nothing is sent.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { useProjectUpdate } from "./project-update";

const props = defineProps<{ projectId: string | undefined; visible: boolean }>();
const emit = defineEmits<{ close: [] }>();

const { may, ask, write } = useProjectUpdate();
const saving = useSaving();

async function tell() {
  // Closing the sheet clears what was made, so the id is read now.
  const id = props.projectId;
  if (!id) return;
  await saving.run(async () => {
    try {
      const moment = await ask(id, { made: true });
      if (!moment) return void toast.error("Residents can't see this project, so there is nothing to tell them.");
      await write(id, moment, () => emit("close"));
    } catch (e) {
      toast.error(failureReason(e, "The draft didn't save"));
    }
  });
}
</script>

<template>
  <div v-if="may && visible && projectId" class="space-y-1" data-testid="paper-tell">
    <AppButton type="button" variant="outline" class="min-h-[44px] sm:min-h-0" :saving="saving.is()" saving-label="Writing…" data-testid="paper-tell-residents" @click="tell">Tell Residents</AppButton>
    <p class="text-sm t-text-muted">We write a draft for you. Nothing is sent until you send it.</p>
  </div>
</template>
