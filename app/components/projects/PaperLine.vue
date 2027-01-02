<!-- PaperLine: one line of the paper as a sentence with its value, and where it was found (the paper wizard). -->
<script setup lang="ts">
import type { PaperSource } from "#core/shared/projects/from-paper";

defineProps<{ label: string; inputId?: string; note?: string | null; source?: PaperSource | null }>();
</script>

<template>
  <div class="grid min-w-0 content-start gap-1.5" data-testid="paper-line">
    <Label :for="inputId">{{ label }}</Label>
    <slot />
    <p v-if="note" class="type-meta break-words" data-testid="paper-note">{{ note }}<template v-if="source?.words">: “{{ source.words }}”</template></p>
  </div>
</template>
