<script setup lang="ts">
// A small drawing of a kind of section or a list look. Drawn from `currentColor`
// only, so it sits on any theme. Decorative: its label is always beside it.
import { SKETCHES, type SketchKind } from "#core/shared/landing/sketches";

const props = defineProps<{ kind: SketchKind }>();
const shapes = computed(() => SKETCHES[props.kind]);
const OPACITY = { ink: 0.75, soft: 0.3, fill: 0.1, photo: 0.16 } as const;
</script>

<template>
  <svg viewBox="0 0 96 60" fill="currentColor" aria-hidden="true" focusable="false">
    <template v-for="(s, n) in shapes" :key="n">
      <rect :x="s[1]" :y="s[2]" :width="s[3]" :height="s[4]" :rx="s[5] ?? 1" :fill-opacity="OPACITY[s[0]]" />
      <template v-if="s[0] === 'photo'">
        <circle :cx="s[1] + s[3] * 0.74" :cy="s[2] + s[4] * 0.28" :r="Math.min(s[3], s[4]) * 0.09" fill-opacity="0.4" />
        <path
          :d="`M${s[1]} ${s[2] + s[4]}L${s[1] + s[3] * 0.36} ${s[2] + s[4] * 0.5}L${s[1] + s[3] * 0.58} ${s[2] + s[4] * 0.76}L${s[1] + s[3] * 0.72} ${s[2] + s[4] * 0.62}L${s[1] + s[3]} ${s[2] + s[4]}Z`"
          fill-opacity="0.32"
        />
      </template>
    </template>
  </svg>
</template>
