<!--
  StoragePhoneFileRow — one file on a phone (docs/plan-ux-rollout.md W11.4):
  an <AppGroupedRow> (name, then "type · size · date" as one meta line) that
  opens the file, and a ⋯ beside it carrying the page's verbs (Open, Share, …)
  as <DropdownMenuItem>s in the default slot. No swipe: documents never swipe
  (plan 2.3). Used by the Documents library and the Files manager.
-->
<script lang="ts">
import type { FileKind } from "#core/app/composables/useStorageFormat";

const KIND_LABEL: Record<FileKind, string> = {
  image: "Image",
  pdf: "PDF",
  video: "Video",
  audio: "Audio",
  doc: "Document",
  sheet: "Spreadsheet",
  slides: "Slides",
  archive: "Archive",
  text: "Text",
  other: "File",
};

/** "PDF · 1.2 MB · Mar 4, 2026": the row's one meta line, skipping what is unknown. */
export function phoneFileMeta(
  kind: FileKind,
  size: string | null | undefined,
  date: string | null | undefined,
): string {
  const when = date
    ? new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : "";
  return [KIND_LABEL[kind], size && size !== "—" ? size : "", when].filter(Boolean).join(" · ");
}
</script>

<script setup lang="ts">
defineProps<{
  title: string;
  meta?: string;
  /** The row is a link (a record with a route); otherwise a button that emits `open`. */
  to?: string;
  icon?: string;
}>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <div class="flex items-center pr-2" data-testid="phone-file-row">
    <AppGroupedRow
      class="min-w-0 flex-1"
      :title="title"
      :meta="meta"
      :to="to"
      :button="!to"
      :icon="icon"
      @click="!to && emit('open')"
    />
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <AppButton
          variant="ghost"
          size="icon-sm"
          class="min-h-11 min-w-11 shrink-0"
          :aria-label="`More for ${title}`"
          data-testid="phone-file-more"
        >
          <Icon name="lucide:more-horizontal" />
        </AppButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end">
        <slot />
      </AppDropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
