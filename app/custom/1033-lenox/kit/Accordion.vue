<!-- The old site's accordion: each item a heading that opens its slot. Written as open from the start, several at once. -->
<script setup lang="ts">
import UIcon from "./UIcon.vue";

const props = defineProps<{ items: { key: string; label: string; icon?: string; slot: string }[]; multiple?: boolean; defaultOpen?: boolean }>();
const open = ref(new Set<string>(props.defaultOpen ? props.items.map((i) => i.key) : []));
function toggle(key: string) {
  const next = new Set(props.multiple ? open.value : [...open.value].filter((k) => k === key));
  if (next.has(key)) next.delete(key);
  else next.add(key);
  open.value = next;
}
</script>

<template>
  <div class="w-full">
    <div v-for="item in items" :key="item.key" class="border-b border-gray-200">
      <h3>
        <button
          type="button"
          class="flex w-full items-center justify-between py-4 text-sm font-medium hover:underline"
          :aria-expanded="open.has(item.key)"
          :aria-controls="`ac-panel-${item.key}`"
          @click="toggle(item.key)"
        >
          <span class="flex items-center gap-2"><UIcon v-if="item.icon" :name="item.icon" class="h-4 w-4" />{{ item.label }}</span>
          <Icon name="lucide:chevron-down" class="h-4 w-4 shrink-0 text-gray-500 transition-transform duration-200" :class="open.has(item.key) ? 'rotate-180' : ''" aria-hidden="true" />
        </button>
      </h3>
      <div v-show="open.has(item.key)" :id="`ac-panel-${item.key}`" class="pb-4 text-sm">
        <slot :name="item.slot" :item="item" />
      </div>
    </div>
  </div>
</template>
