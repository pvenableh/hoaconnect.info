<!-- The old site's tabs, as this page uses them: a row of choices, the chosen one by its index. -->
<script setup lang="ts">
defineProps<{ items: { label: string }[] }>();
const model = defineModel<number>({ default: 0 });
</script>

<template>
  <div class="inline-flex h-9 w-full items-center justify-center rounded-lg bg-gray-100 p-1 text-gray-500" role="tablist">
    <button
      v-for="(item, index) in items"
      :key="index"
      type="button"
      role="tab"
      :aria-selected="model === index"
      class="inline-flex flex-1 items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-all"
      :class="model === index ? 'bg-white text-gray-900 shadow' : 'hover:text-gray-900'"
      @click="model = index"
    >
      {{ item.label }}
    </button>
  </div>
</template>
