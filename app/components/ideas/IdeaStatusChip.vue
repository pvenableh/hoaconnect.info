<script setup lang="ts">
/**
 * An idea's status in the words members see (core/shared/ideas/status.ts),
 * toned by where it stands: new and under review are quiet, a vote is
 * information, approved and done are good news, declined is a no.
 */
import { IDEA_STATUS_TEXT } from "#core/shared/ideas/status";
import type { IdeaStatus } from "#core/shared/ideas/records";

const props = defineProps<{ status: IdeaStatus }>();

const TONES: Record<IdeaStatus, string> = {
  submitted: "t-bg-subtle t-text-secondary",
  under_review: "bg-warning/15 text-warning",
  voting: "bg-info/15 text-info",
  approved: "bg-success/15 text-success",
  declined: "bg-destructive/15 text-destructive",
  done: "bg-success/15 text-success",
};
const ICONS: Record<IdeaStatus, string> = {
  submitted: "lucide:sparkle",
  under_review: "lucide:eye",
  voting: "lucide:vote",
  approved: "lucide:check",
  declined: "lucide:x",
  done: "lucide:check-check",
};
</script>

<template>
  <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="TONES[props.status]" :data-status="props.status">
    <Icon :name="ICONS[props.status]" class="size-3" aria-hidden="true" />
    {{ IDEA_STATUS_TEXT[props.status] }}
  </span>
</template>
