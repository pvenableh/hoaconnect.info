<!-- The old site's button, as this page uses it: a link in a system's colour, solid or outlined. -->
<script setup lang="ts">
const props = withDefaults(defineProps<{ color?: string; variant?: "solid" | "outline"; to?: string; target?: string }>(), {
  color: "blue",
  variant: "solid",
});
const TONES: Record<string, { solid: string; outline: string }> = {
  purple: { solid: "bg-purple-600 text-white hover:bg-purple-700", outline: "border border-purple-600 text-purple-700 hover:bg-purple-50" },
  blue: { solid: "bg-blue-500 text-white hover:bg-blue-600", outline: "border border-blue-500 text-blue-600 hover:bg-blue-50" },
  orange: { solid: "bg-orange-600 text-white hover:bg-orange-700", outline: "border border-orange-600 text-orange-700 hover:bg-orange-50" },
};
const tone = computed(() => (TONES[props.color] ?? TONES.blue!)[props.variant]);
const external = computed(() => /^https?:/.test(props.to ?? ""));
</script>

<template>
  <NuxtLink
    :to="to"
    :target="target"
    :rel="external ? 'noopener noreferrer' : undefined"
    :external="external"
    class="inline-flex h-9 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors"
    :class="tone"
  >
    <slot />
  </NuxtLink>
</template>
