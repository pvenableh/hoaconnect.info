<!--
  The section head every written block shares (docs/spec-page-themes.md §2.1):
  number, category, heading, body and "continues". Edits the block in place.
-->
<script setup lang="ts">
import {
  MAX_BLOCK_HEADING_LENGTH,
  MAX_CATEGORY_LENGTH,
  MAX_NUMBER_LABEL_LENGTH,
  MAX_SECTION_BODY_LENGTH,
  type PageSectionHead,
} from "#core/shared/pages/blocks";

const props = defineProps<{ block: PageSectionHead & { id: string }; titlePlaceholder?: string }>();
// Edited in place, through a local handle (as LandingBuilderContentEditor does).
const b = computed(() => props.block);
</script>

<template>
  <div class="grid gap-3">
    <div class="grid grid-cols-[6rem_1fr] gap-3">
      <div class="grid gap-1.5">
        <Label :for="`head-number-${b.id}`">Number</Label>
        <AppInput :id="`head-number-${b.id}`" v-model="b.number_label" :maxlength="MAX_NUMBER_LABEL_LENGTH" placeholder="01" />
      </div>
      <div class="grid gap-1.5">
        <Label :for="`head-category-${b.id}`">Category</Label>
        <AppInput :id="`head-category-${b.id}`" v-model="b.category" :maxlength="MAX_CATEGORY_LENGTH" placeholder="Amenities" />
      </div>
    </div>
    <div class="grid gap-1.5">
      <Label :for="`head-title-${b.id}`">Heading</Label>
      <AppInput :id="`head-title-${b.id}`" v-model="b.title" :maxlength="MAX_BLOCK_HEADING_LENGTH" :placeholder="titlePlaceholder ?? 'Laundry room'" />
    </div>
    <div class="grid gap-1.5">
      <Label :for="`head-body-${b.id}`">Intro text</Label>
      <AppTextarea :id="`head-body-${b.id}`" v-model="b.body" rows="3" :maxlength="MAX_SECTION_BODY_LENGTH" />
    </div>
    <label class="flex items-center gap-2 text-sm t-text-secondary cursor-pointer">
      <input v-model="b.continues" type="checkbox" />
      Continue the section above (same background and number column)
    </label>
  </div>
</template>
