<script setup lang="ts">
// The lists of a section, in order: each picks how it looks from drawings and
// holds its items. Columns are worked out; Fine tune can override them.
import { itemsForLook, lookHasIcons, lookHasTitles } from "#core/shared/landing/section-kinds";
import { MAX_LISTS_PER_BLOCK, type LandingList, type ListLook } from "#core/shared/utils/landing";

const model = defineModel<LandingList[]>({ required: true });

function setLook(list: LandingList, look: ListLook) {
  list.items = itemsForLook(list.items, look);
  list.look = look;
}
const add = () => (model.value = [...model.value, { look: model.value.length ? "ruled" : "bullets", items: [{ text: "" }] }]);
const remove = (index: number) => (model.value = model.value.filter((_, n) => n !== index));
function up(index: number) {
  const next = [...model.value];
  [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
  model.value = next;
}
const nameOf = (index: number) => (model.value.length > 1 ? `List ${index + 1}` : "List");
</script>

<template>
  <div class="space-y-3">
    <section v-for="(list, i) in model" :key="i" class="space-y-3 rounded-lg border t-border p-3" :aria-label="nameOf(i)">
      <div class="flex items-center justify-between gap-2">
        <p class="text-sm font-medium t-text">{{ nameOf(i) }}</p>
        <div class="flex items-center">
          <AppButton v-if="i > 0" type="button" variant="ghost" size="sm" @click="up(i)">Move up</AppButton>
          <AppButton type="button" variant="ghost" size="sm" :aria-label="`Remove ${nameOf(i)}`" @click="remove(i)">Remove</AppButton>
        </div>
      </div>
      <LandingBuilderLookSwatches :model-value="list.look" @update:model-value="setLook(list, $event as ListLook)" />
      <AppInput
        v-if="list.look === 'ruled' || list.heading"
        v-model="list.heading"
        placeholder="Heading (optional), like “Recent improvements”"
        :aria-label="`Heading of ${nameOf(i)}`"
      />
      <LandingBuilderItemList v-model="list.items" :icons="lookHasIcons(list.look)" :titles="lookHasTitles(list.look)" />
    </section>
    <AppButton v-if="model.length < MAX_LISTS_PER_BLOCK" type="button" variant="outline" size="sm" @click="add">
      <Icon name="lucide:plus" class="mr-1.5 size-4" /> {{ model.length ? "Add another list" : "Add a list" }}
    </AppButton>
  </div>
</template>
