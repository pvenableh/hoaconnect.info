<!--
  MembersAiAccessLines — what one person can use and why, as two sentences.
  Used by the settings People list, the member panel and the override sheet.
-->
<script setup lang="ts">
import { AI_SURFACE_LABELS, accessLines, type AiPerson } from "#core/shared/ai/people";
import { surfacesForRole, type AiOrg } from "#core/shared/ai/access";

const props = defineProps<{ org: AiOrg; person: AiPerson }>();

const lines = computed(() => accessLines(props.org, props.person));
const say = (allowed: boolean) =>
  lines.value
    .filter((l) => l.allowed === allowed)
    .map((l) => `${AI_SURFACE_LABELS[l.surface].label} (${l.reason})`)
    .join(", ");
const can = computed(() => say(true));
const cannot = computed(() => say(false));
const none = computed(() => {
  if (lines.value.length) return "";
  return surfacesForRole(props.person.who).length ? "The assistant is off for this community." : "Only active members have access.";
});
</script>

<template>
  <span class="block" data-ai-lines>
    <span v-if="can" class="type-meta block" data-ai-can>Can use: {{ can }}</span>
    <span v-if="cannot" class="type-meta block t-text-muted" data-ai-cannot>Not: {{ cannot }}</span>
    <span v-if="none" class="type-meta block">{{ none }}</span>
  </span>
</template>
