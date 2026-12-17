<!-- The old site's full-screen modal: a photo over the page. Escape or a click outside the photo closes it. -->
<script setup lang="ts">
defineProps<{ fullscreen?: boolean }>();
const open = defineModel<boolean>({ default: false });
onKeyStroke("Escape", () => {
  if (open.value) open.value = false;
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[100] bg-black/90" role="dialog" aria-modal="true" aria-label="Photo" @click.self="open = false">
      <slot />
    </div>
  </Teleport>
</template>
