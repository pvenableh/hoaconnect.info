<script setup lang="ts">
/**
 * HomeCaughtUp — the stack when nothing needs you: a check, one plain sentence
 * (caughtUpLine), an optional second line, and at most one plan suggestion
 * for an admin. The ghosts go; the home is never blank.
 */
import type { CaughtUpLine, PlanSuggestion } from "#core/shared/home/needs";

defineProps<{ line: CaughtUpLine; suggestion?: PlanSuggestion | null }>();
const { buildOrgPath } = useOrgNavigation();
</script>

<template>
  <div class="ios-card px-5 pb-4.5 pt-5" role="status" data-testid="home-caught-up">
    <div class="mb-1.5 grid h-9 w-9 place-items-center rounded-full caught-up__check" aria-hidden="true">
      <Icon name="i-lucide-check" class="h-5 w-5" />
    </div>
    <h3 class="text-lg font-semibold t-text">{{ line.line }}</h3>
    <p v-if="line.second" class="text-sm t-text-secondary">{{ line.second }}</p>
    <div v-if="suggestion" class="mt-3.5 flex flex-wrap items-center gap-1.5 border-t pt-2 text-sm t-text-secondary" data-testid="home-plan-suggestion">
      {{ suggestion.line }}
      <AppButton as-child variant="link" size="sm" class="min-h-11 px-1">
        <NuxtLink :to="buildOrgPath(suggestion.path)">{{ suggestion.action }}</NuxtLink>
      </AppButton>
    </div>
  </div>
</template>

<style scoped>
.caught-up__check {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}
</style>
