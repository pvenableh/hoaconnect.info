<!-- The comparison table (docs/spec-page-themes.md §2.6). Edits the block in place. -->
<script setup lang="ts">
import { COMPARE_TONES, MAX_COMPARE_COLUMNS, MAX_COMPARE_ROWS, MIN_COMPARE_COLUMNS, type PageCompareBlock } from "#core/shared/pages/blocks";
import { addCompareColumn, moveItem, newCompareRow, removeCompareColumn } from "#core/shared/pages/editor";
import { COMPARE_TONE_TEXT } from "#core/shared/pages/labels";

const props = defineProps<{ block: PageCompareBlock }>();
// Edited in place, through a local handle (as LandingBuilderContentEditor does).
const b = computed(() => props.block);
</script>

<template>
  <div class="grid gap-4">
    <PageBuilderSectionHeadFields :block="block" />

    <div class="grid gap-2">
      <div class="flex items-center justify-between gap-2">
        <Label>Columns ({{ MIN_COMPARE_COLUMNS }} to {{ MAX_COMPARE_COLUMNS }})</Label>
        <AppButton type="button" variant="outline" size="sm" :disabled="b.columns.length >= MAX_COMPARE_COLUMNS" @click="addCompareColumn(b)">
          <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add column
        </AppButton>
      </div>
      <div v-for="(_, i) in b.columns" :key="i" class="flex items-center gap-2">
        <AppInput v-model="b.columns[i]" maxlength="40" :placeholder="`Column ${i + 1} heading`" :aria-label="`Column ${i + 1} heading`" />
        <AppButton
          type="button"
          variant="ghost"
          size="sm"
          class="w-8 h-8 p-0 shrink-0"
          :disabled="b.columns.length <= MIN_COMPARE_COLUMNS"
          :aria-label="`Remove column ${i + 1}`"
          @click="removeCompareColumn(b, i)"
        >
          <Icon name="lucide:trash-2" class="w-4 h-4 text-destructive" />
        </AppButton>
      </div>
    </div>

    <div v-for="(row, r) in b.rows" :key="r" class="grid gap-2 border-t t-border pt-3" :data-row="r">
      <div class="flex items-center gap-2">
        <AppInput v-model="row.label" maxlength="80" :placeholder="`Row ${r + 1} name`" :aria-label="`Row ${r + 1} name`" />
        <PageBuilderItemControls :index="r" :count="b.rows.length" what="row" @move="moveItem(b.rows, r, $event)" @remove="b.rows.splice(r, 1)" />
      </div>
      <div v-for="(cell, i) in row.cells" :key="i" class="flex items-center gap-2 pl-3">
        <AppInput v-model="cell.text" maxlength="60" :placeholder="b.columns[i] || `Column ${i + 1}`" :aria-label="`Row ${r + 1}, column ${i + 1}`" />
        <select v-model="cell.tone" class="h-9 w-28 shrink-0 rounded-md border border-input bg-background px-2 text-sm" :aria-label="`Row ${r + 1}, column ${i + 1} mark`">
          <option v-for="t in COMPARE_TONES" :key="t" :value="t">{{ COMPARE_TONE_TEXT[t] }}</option>
        </select>
      </div>
    </div>
    <AppButton type="button" variant="outline" size="sm" class="justify-self-start" :disabled="b.rows.length >= MAX_COMPARE_ROWS" @click="b.rows.push(newCompareRow(b.columns.length))">
      <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add row
    </AppButton>

    <div class="grid gap-1.5">
      <Label :for="`compare-footnote-${b.id}`">Footnote</Label>
      <AppInput :id="`compare-footnote-${b.id}`" v-model="b.footnote" maxlength="300" />
    </div>
  </div>
</template>
