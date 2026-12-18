<script setup lang="ts">
/**
 * A page's documents block (docs/spec-pages.md, "The records" › documents):
 * the published documents of a category or folder, newest first, as the
 * Documents page lists them to this viewer. Each opens through the documents
 * page (`path`, given by the route). An editor also reads how many drafts the
 * list leaves out, so an empty list doesn't look like a broken one.
 */
import type { ResolvedDocumentsBlock } from "#core/server/utils/page-blocks";

const props = defineProps<{ block: ResolvedDocumentsBlock }>();
const { buildOrgPath } = useOrgNavigation();

const heading = computed(() => props.block.heading || props.block.sourceName || "Documents");
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "";
const kindOf = (type: string | null | undefined, name: string | null | undefined) => {
  const ext = name?.split(".").pop();
  if (ext && ext !== name) return ext.toUpperCase();
  return type?.split("/").pop()?.toUpperCase() ?? "";
};
// Editors only (the route counts drafts for them alone): why the list is short.
const drafts = computed(() => props.block.draftCount ?? 0);
const draftsText = computed(() =>
  drafts.value === 1 ? "1 draft here isn't listed until it's published." : `${drafts.value} drafts here aren't listed until they're published.`
);
const iconOf = (type: string | null | undefined) =>
  type?.startsWith("image/") ? "lucide:image" : type === "application/pdf" ? "lucide:file-text" : "lucide:file";
</script>

<template>
  <section class="space-y-3" :data-page-block="block.id" data-page-block-type="documents" :aria-labelledby="`page-block-${block.id}`">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <h2 :id="`page-block-${block.id}`" class="type-section t-text">{{ heading }}</h2>
      <AppButton variant="outline" size="sm" as-child>
        <NuxtLink :to="buildOrgPath('/documents')">All documents</NuxtLink>
      </AppButton>
    </div>

    <ul v-if="block.documents.length" class="ios-card divide-y t-border-divider">
      <li v-for="doc in block.documents" :key="doc.id">
        <NuxtLink :to="buildOrgPath(doc.path)" class="flex items-center gap-3 p-3 sm:p-4 ios-press" :data-page-document="doc.id">
          <span class="size-9 rounded-lg t-bg-subtle flex items-center justify-center shrink-0">
            <Icon :name="iconOf(doc.file?.type)" class="size-4 t-text-muted" aria-hidden="true" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium t-text truncate">{{ doc.title }}</span>
            <span class="block text-xs t-text-muted">
              <template v-if="doc.category">{{ doc.category.name }}</template>
              <template v-if="doc.category && doc.date"> · </template>
              <template v-if="doc.date">{{ when(doc.date) }}</template>
              <template v-if="doc.file && kindOf(doc.file.type, doc.file.filename)"> · {{ kindOf(doc.file.type, doc.file.filename) }}</template>
            </span>
          </span>
          <Icon name="lucide:chevron-right" class="size-4 t-text-muted shrink-0" aria-hidden="true" />
        </NuxtLink>
      </li>
    </ul>
    <AppEmptyState v-else size="sm" icon="lucide:file-text" title="Nothing published here yet" description="Documents the board publishes here will show in this list." />
    <p v-if="drafts" class="flex items-start gap-1.5 text-sm t-text-tertiary" data-testid="page-documents-drafts">
      <Icon name="lucide:eye-off" class="size-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      <span>{{ draftsText }} Only editors see this note.</span>
    </p>
  </section>
</template>
