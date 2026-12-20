<!--
  DecisionsApprovalReference — one line saying where the board's approval
  stands, for the idea and project pages (docs/spec-decision-track.md, slice 2,
  "Easy reference, both ways"): "Approved by the board at the Board meeting on
  January 14, 2027, 4 to 1", linking to that meeting's minutes.

  Read from GET /api/org/board-approvals, which answers only the board and
  whoever runs decisions or projects. Anyone else, and anything not yet sent to
  the board, draws nothing.
-->
<script setup lang="ts">
import type { BoardApproval } from "#core/app/composables/useBoardApprovals";
import { approvalLine } from "#core/app/composables/useBoardApprovals";

const props = defineProps<{ pollId?: string | null; ideaId?: string | null }>();

const api = useBoardApprovals();
const { buildOrgPath } = useOrgNavigation();
const presentationsBase = usePresentationsBase();

const approval = ref<BoardApproval | null>(null);
async function load() {
  approval.value = null;
  try {
    if (props.pollId) approval.value = (await api.forDecision(props.pollId)).approval;
    else if (props.ideaId) approval.value = (await api.forIdea(props.ideaId)).approval;
  } catch {
    approval.value = null;
  }
}
watch(() => [props.pollId, props.ideaId], load, { immediate: true });

const meetingHref = computed(() => (approval.value?.meeting ? buildOrgPath(`${presentationsBase.meetings()}/${approval.value.meeting.id}/minutes`) : null));
</script>

<template>
  <p v-if="approval" class="text-sm t-text-secondary" data-testid="approval-reference">
    <Icon name="lucide:gavel" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
    {{ approvalLine(approval) }}
    <NuxtLink v-if="meetingHref && approval.status !== 'pending'" :to="meetingHref" class="t-accent-app underline">The minutes</NuxtLink>
  </p>
</template>
