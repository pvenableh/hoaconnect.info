<!--
  CopyButton — copies one value (a Zelle address, a memo) and says so politely.
-->
<script setup lang="ts">
const props = defineProps<{ value: string; label: string }>();
const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value);
  } catch {
    return; // no clipboard: the value is on screen and selectable
  }
  copied.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => (copied.value = false), 2000);
}
</script>

<template>
  <AppButton type="button" variant="ghost" size="sm" :aria-label="`Copy ${label}`" @click="copy">
    <span aria-live="polite">{{ copied ? "Copied" : "Copy" }}</span>
  </AppButton>
</template>
