<script setup lang="ts">
/**
 * Where a PDF import stands (docs/spec-meeting-presentations.md, "PDF
 * import"): "Page 7 of 24" with Cancel while it runs; after a failure or a
 * cancel, what was stored and "Retry from page N". Used by the deck editor
 * and the Presentations tab; the run is usePresentationImport.
 */
import { importProgressLabel, type ImportState } from "#core/shared/presentations/import";

const props = defineProps<{ state: ImportState }>();
defineEmits<{ cancel: []; retry: []; dismiss: [] }>();

const storedLine = computed(() => {
  const n = props.state.stored;
  return `${n} of ${props.state.total} page${props.state.total === 1 ? "" : "s"}`;
});
</script>

<template>
  <div class="ios-card p-4" data-testid="pdf-import-status">
    <div v-if="state.status === 'running'" class="flex flex-wrap items-center gap-3">
      <span class="spinner-ios spinner-ios--sm" aria-hidden="true" />
      <p class="min-w-0 flex-1 text-sm t-text" role="status" aria-live="polite">
        <span class="font-medium">Importing {{ state.fileName }}</span>
        <span class="t-text-muted tabular-nums"> · {{ importProgressLabel(state) }}</span>
        <span v-if="state.cancelling" class="t-text-muted"> · stopping after this page</span>
      </p>
      <AppButton type="button" variant="outline" size="sm" :disabled="state.cancelling" @click="$emit('cancel')">Cancel</AppButton>
    </div>

    <p v-else-if="state.status === 'done'" class="flex items-center gap-3 text-sm t-text" role="status">
      <Icon name="lucide:circle-check" class="size-5 shrink-0 text-primary" aria-hidden="true" />
      Imported {{ storedLine }}
    </p>

    <div v-else class="flex flex-wrap items-center gap-3">
      <Icon
        :name="state.status === 'failed' ? 'lucide:circle-alert' : 'lucide:circle-pause'"
        :class="['size-5 shrink-0', state.status === 'failed' ? 'text-destructive' : 't-text-muted']"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1 text-sm" role="status">
        <p class="font-medium t-text">
          {{ state.status === "failed" ? `Page ${state.failedPage} of ${state.fileName} was not imported` : `Import of ${state.fileName} stopped` }}
        </p>
        <p class="t-text-muted tabular-nums">
          {{ storedLine }} imported<span v-if="state.status === 'failed' && state.error"> · {{ state.error }}</span>
        </p>
      </div>
      <AppButton v-if="state.failedPage" type="button" size="sm" data-testid="pdf-import-retry" @click="$emit('retry')">
        {{ state.status === "failed" ? "Retry" : "Continue" }} from page {{ state.failedPage }}
      </AppButton>
      <AppButton type="button" variant="ghost" size="sm" @click="$emit('dismiss')">Dismiss</AppButton>
    </div>
  </div>
</template>
