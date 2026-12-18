<!--
  AppGlassCapsule — a regular-glass capsule that floats over the page (the top
  bar's search, "+" and avatar; plan P8). The control inside stays a plain
  transparent button; the capsule is the material, so the control keeps its own
  hit area and ring. Over a photo it wears the opposite ink (useGlassTone, P4).
-->
<script setup lang="ts">
import { useGlassTone } from "#core/app/composables/useGlassTone";
import { useGlassLens } from "#core/app/composables/useGlassLens";

const el = ref<HTMLElement | null>(null);
useGlassTone(el);
useGlassLens(el);
</script>

<template>
  <span ref="el" class="app-glass-capsule lg lg-press"><slot /></span>
</template>

<style scoped>
.app-glass-capsule {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: none;
  width: var(--chrome-btn, 40px);
  height: var(--chrome-btn, 40px);
  border-radius: 999px;
}
</style>
