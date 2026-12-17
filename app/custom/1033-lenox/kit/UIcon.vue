<!-- The page names its icons the old way (i-heroicons-…); each is drawn with its nearest match in the app's set. -->
<script setup lang="ts">
const props = defineProps<{ name: string }>();
const ICONS: Record<string, string> = {
  "arrow-right-start-on-rectangle": "lucide:log-out",
  bolt: "lucide:zap",
  "bolt-solid": "lucide:zap",
  calculator: "lucide:calculator",
  "check-badge": "lucide:badge-check",
  "check-circle": "lucide:circle-check",
  "cog-6-tooth": "lucide:settings",
  "cog-solid": "lucide:settings",
  "currency-dollar": "lucide:circle-dollar-sign",
  "exclamation-triangle": "lucide:triangle-alert",
  "exclamation-triangle-solid": "lucide:triangle-alert",
  "face-smile": "lucide:smile",
  "light-bulb": "lucide:lightbulb",
  "percent-badge": "lucide:badge-percent",
  "puzzle-piece": "lucide:puzzle",
  "shield-check": "lucide:shield-check",
  "shield-check-solid": "lucide:shield-check",
  "shield-exclamation": "lucide:shield-alert",
  "shield-exclamation-solid": "lucide:shield-alert",
  signal: "lucide:signal",
  "star-solid": "lucide:star",
  wifi: "lucide:wifi",
  "x-circle": "lucide:circle-x",
  "x-mark": "lucide:x",
};
const key = computed(() => props.name.replace(/^i-heroicons-/, ""));
const icon = computed(() => ICONS[key.value] ?? "lucide:circle");
// The old set's "-solid" icons are filled shapes.
const solid = computed(() => key.value.endsWith("-solid"));
</script>

<template>
  <Icon :name="icon" class="inline-block shrink-0" :class="solid ? 'ac-icon--solid' : ''" aria-hidden="true" />
</template>

<style scoped>
.ac-icon--solid :deep(path),
.ac-icon--solid :deep(polygon) {
  fill: currentColor;
  fill-opacity: 0.25;
}
</style>
