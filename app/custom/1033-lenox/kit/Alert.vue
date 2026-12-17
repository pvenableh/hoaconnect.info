<!-- The old site's alert: an icon, a title and a line of text. -->
<script setup lang="ts">
import UIcon from "./UIcon.vue";

defineProps<{ title?: string; description?: string; icon?: string; color?: string; variant?: string }>();
</script>

<template>
  <div class="relative w-full rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-900" role="note">
    <UIcon v-if="icon" :name="icon" class="absolute left-4 top-4 h-4 w-4" />
    <h5 v-if="title" class="mb-1 pl-7 font-medium leading-none tracking-tight">{{ title }}</h5>
    <div v-if="description" class="pl-7 text-sm">{{ description }}</div>
  </div>
</template>
