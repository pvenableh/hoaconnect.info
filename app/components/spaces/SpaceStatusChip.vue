<script setup lang="ts">
/**
 * A space's status for whoever runs spaces (docs/spec-spaces.md): free is
 * good news, assigned is quiet information, out of service is a no.
 * Members never see a status.
 */
import type { SpaceStatus } from "#core/shared/spaces/records";

const props = defineProps<{ status: SpaceStatus }>();

const TEXT: Record<SpaceStatus, string> = { available: "Free", assigned: "Assigned", out_of_service: "Out of service" };
const TONES: Record<SpaceStatus, "good" | "neutral" | "bad"> = { available: "good", assigned: "neutral", out_of_service: "bad" };
</script>

<template>
  <AppStatusDot :tone="TONES[props.status]" :label="TEXT[props.status]" :data-status="props.status" />
</template>
