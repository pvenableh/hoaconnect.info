<script setup lang="ts">
/**
 * A space's status for whoever runs spaces (docs/spec-spaces.md): free is
 * good news, assigned is quiet information, out of service is a no.
 * Members never see a status.
 */
import type { SpaceStatus } from "#core/shared/spaces/records";

const props = defineProps<{ status: SpaceStatus }>();

const TEXT: Record<SpaceStatus, string> = { available: "Free", assigned: "Assigned", out_of_service: "Out of service" };
const TONES: Record<SpaceStatus, string> = {
  available: "bg-success/15 text-success",
  assigned: "bg-info/15 text-info",
  out_of_service: "bg-destructive/15 text-destructive",
};
const ICONS: Record<SpaceStatus, string> = { available: "lucide:circle", assigned: "lucide:house", out_of_service: "lucide:ban" };
</script>

<template>
  <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="TONES[props.status]" :data-status="props.status">
    <Icon :name="ICONS[props.status]" class="size-3" aria-hidden="true" />
    {{ TEXT[props.status] }}
  </span>
</template>
