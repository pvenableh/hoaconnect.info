<!-- The old site's solid badge, in the page's six colours. -->
<script setup lang="ts">
const props = withDefaults(defineProps<{ color?: string; variant?: string }>(), { color: "blue", variant: "solid" });
const TONES: Record<string, string> = {
  green: "bg-green-500 text-white",
  yellow: "bg-yellow-500 text-white",
  orange: "bg-orange-500 text-white",
  red: "bg-red-500 text-white",
  purple: "bg-purple-600 text-white",
  blue: "bg-blue-500 text-white",
};
const tone = computed(() => TONES[props.color] ?? TONES.blue);
</script>

<template>
  <span class="inline-flex items-center rounded-md px-2 py-1 text-xs leading-4" :class="tone"><slot /></span>
</template>
