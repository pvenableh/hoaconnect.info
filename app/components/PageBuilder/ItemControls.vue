<!-- Up, down and remove for one row of a block's list. -->
<script setup lang="ts">
defineProps<{ index: number; count: number; what: string }>();
const emit = defineEmits<{ (e: "move", direction: -1 | 1): void; (e: "remove"): void }>();
</script>

<template>
  <div class="flex items-center gap-0.5 shrink-0">
    <AppButton type="button" variant="ghost" size="sm" class="w-8 h-8 p-0" :disabled="index === 0" :aria-label="`Move ${what} ${index + 1} up`" @click="emit('move', -1)">
      <Icon name="lucide:chevron-up" class="w-4 h-4" />
    </AppButton>
    <AppButton type="button" variant="ghost" size="sm" class="w-8 h-8 p-0" :disabled="index === count - 1" :aria-label="`Move ${what} ${index + 1} down`" @click="emit('move', 1)">
      <Icon name="lucide:chevron-down" class="w-4 h-4" />
    </AppButton>
    <AppButton type="button" variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove ${what} ${index + 1}`" @click="emit('remove')">
      <Icon name="lucide:trash-2" class="w-4 h-4 text-destructive" />
    </AppButton>
  </div>
</template>
