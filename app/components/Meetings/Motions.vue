<!--
  MeetingsMotions — the board motions on a meeting (docs/spec-decision-track.md,
  slice 2, "Easy reference, both ways"): each with its result in words and the
  roll call by name once decided, linking to the decision it came from and the
  project it started. Listed beside the minutes, never merged into them: the
  minutes carry their own row for each, written when the vote closed.

  Draws nothing when the meeting has no motions, or when the route refuses the
  caller (motions are for the board and whoever runs meetings).
-->
<script setup lang="ts">
import type { MeetingMotion } from "#core/app/composables/useBoardApprovals";
import { approvalLine } from "#core/app/composables/useBoardApprovals";

const props = defineProps<{ meetingId: string }>();

const api = useBoardApprovals();
const { buildOrgPath } = useOrgNavigation();

const motions = ref<MeetingMotion[]>([]);
async function load() {
  try {
    motions.value = (await api.motionsFor(props.meetingId)).motions;
  } catch {
    motions.value = [];
  }
}
watch(() => props.meetingId, load, { immediate: true });
</script>

<template>
  <div v-if="motions.length" data-testid="meeting-motions">
    <h4 class="type-micro t-text-secondary mb-1">Board motions</h4>
    <ul class="space-y-2 text-sm">
      <li v-for="m in motions" :key="m.approval.id" class="space-y-0.5" data-testid="meeting-motion">
        <p class="t-text">{{ m.approval.motion }}</p>
        <p class="type-meta">{{ approvalLine(m.approval) }}</p>
        <p v-if="m.roll && m.approval.status !== 'pending'" class="type-meta" data-testid="meeting-motion-roll">{{ m.roll.sentence }}</p>
        <p class="flex flex-wrap gap-x-3">
          <NuxtLink v-if="m.decision" :to="buildOrgPath(`/polls/${m.decision.id}`)" class="app-hit t-accent-app underline">The vote: {{ m.decision.title }}</NuxtLink>
          <NuxtLink v-if="m.project" :to="buildOrgPath(`/projects/${m.project.id}`)" class="app-hit t-accent-app underline">Project: {{ m.project.title }}</NuxtLink>
        </p>
      </li>
    </ul>
  </div>
</template>
