<!-- Info cards (docs/spec-page-themes.md §2.4). Edits the block in place. -->
<script setup lang="ts">
import { MAX_INFO_ITEMS, type PageInfoCardsBlock } from "#core/shared/pages/blocks";
import { moveItem, newInfoItem } from "#core/shared/pages/editor";

const props = defineProps<{ block: PageInfoCardsBlock }>();
// Edited in place, through a local handle (as LandingBuilderContentEditor does).
const b = computed(() => props.block);
</script>

<template>
  <div class="grid gap-4">
    <PageBuilderSectionHeadFields :block="block" />
    <div class="grid gap-1.5">
      <Label :for="`cards-columns-${b.id}`">Columns</Label>
      <select :id="`cards-columns-${b.id}`" v-model.number="b.columns" class="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm">
        <option v-for="n in 3" :key="n" :value="n">{{ n }}</option>
      </select>
    </div>

    <div v-for="(item, i) in b.items" :key="i" class="grid gap-2 border-t t-border pt-3" :data-card="i">
      <div class="flex items-center justify-between gap-2">
        <p class="type-micro t-text-muted">Card {{ i + 1 }}</p>
        <PageBuilderItemControls :index="i" :count="b.items.length" what="card" @move="moveItem(b.items, i, $event)" @remove="b.items.splice(i, 1)" />
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <AppInput v-model="item.label" maxlength="40" placeholder="Small label (Room 104)" :aria-label="`Card ${i + 1} label`" />
        <AppInput v-model="item.title" maxlength="80" placeholder="Title" :aria-label="`Card ${i + 1} title`" />
      </div>
      <AppInput v-model="item.value" maxlength="24" placeholder="Big value, like an access code (optional)" :aria-label="`Card ${i + 1} big value`" />
      <AppTextarea v-model="item.text" rows="3" maxlength="1000" placeholder="Text" :aria-label="`Card ${i + 1} text`" />
      <PageBuilderLinksField v-model="item.links" :max="4" />
    </div>

    <AppButton type="button" variant="outline" size="sm" class="justify-self-start" :disabled="b.items.length >= MAX_INFO_ITEMS" @click="b.items.push(newInfoItem())">
      <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add card
    </AppButton>
  </div>
</template>
