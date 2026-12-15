<!--
  IdeasIdeaReportSheet — report an idea to whoever runs ideas (docs/spec-ideas.md,
  "Moderation": shown at once, reported after). A reason and optional details.
  The report lands on the Moderation page; the idea stays up until the board
  hides it. A second report while one is open answers the same.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { IDEA_REPORT_REASONS, MAX_REPORT_DETAILS_LENGTH, type IdeaReportReason } from "#core/shared/ideas/records";
import { REPORT_REASON_LABELS } from "#core/shared/ideas/moderation";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; ideaId: string }>();
const emit = defineEmits<{ "update:open": [value: boolean]; reported: [] }>();

const { report } = useIdeas();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });
const reason = ref<IdeaReportReason>("spam");
const details = ref("");
const saving = useSaving();
const reasons = IDEA_REPORT_REASONS.map((r) => ({ value: r, label: REPORT_REASON_LABELS[r] }));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    reason.value = "spam";
    details.value = "";
  }
);

async function submit() {
  await saving.run(async () => {
    try {
      await report(props.ideaId, reason.value, details.value.trim() || null);
      toast.success("Reported. The board will take a look.");
      emit("reported");
      isOpen.value = false;
    } catch (e: any) {
      toast.error(failureReason(e, "Your report could not be sent. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Report this idea" description="Tell the board what is wrong. Reports are private: the author is not told who reported it." size="sm">
    <form id="idea-report-form" :ref="saving.root" class="grid gap-4 py-4" data-testid="idea-report-form" @submit.prevent="submit">
      <div class="grid gap-2">
        <Label for="idea-report-reason">Reason</Label>
        <Select v-model="reason">
          <AppSelectTrigger id="idea-report-reason" class="w-full">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="r in reasons" :key="r.value" :value="r.value">{{ r.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div class="grid gap-2">
        <Label for="idea-report-details">Details (optional)</Label>
        <AppTextarea id="idea-report-details" v-model="details" rows="3" :maxlength="MAX_REPORT_DETAILS_LENGTH" placeholder="Anything the board should know" />
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="idea-report-form" :saving="saving.is()" saving-label="Sending…">Send report</AppButton>
    </template>
  </AppBottomSheet>
</template>
