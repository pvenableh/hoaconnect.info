<script setup lang="ts">
/**
 * HomeWhoSheet — "See who": the households that have not acknowledged a notice
 * or signed a form, from the tracking card in the stack
 * (docs/plan-home-hybrid.md, the admin and board sources). The names come with
 * the card's own read (`/api/org/acknowledgments/pending`, `/api/org/forms/pending`);
 * nothing is read again here.
 */
export interface WhoRow {
  memberId: string;
  name: string;
  residency?: string | null;
}

defineProps<{ open: boolean; title: string; description?: string; people: readonly WhoRow[]; route?: string | null }>();
const emit = defineEmits<{ "update:open": [open: boolean] }>();
const { buildOrgPath } = useOrgNavigation();
</script>

<template>
  <AppBottomSheet :open="open" :title="title" :description="description" @update:open="emit('update:open', $event)">
    <div class="space-y-3 p-1" data-testid="home-who-sheet">
      <ul v-if="people.length" class="divide-y">
        <li v-for="p in people" :key="p.memberId" class="flex items-center justify-between gap-3 py-2 text-sm t-text">
          <span class="min-w-0 truncate">{{ p.name }}</span>
          <span v-if="p.residency" class="shrink-0 text-xs t-text-muted capitalize">{{ p.residency }}</span>
        </li>
      </ul>
      <p v-else class="text-sm t-text-muted">Everyone is done.</p>
      <AppButton v-if="route" variant="outline" class="w-full" as-child>
        <NuxtLink :to="buildOrgPath(route)">Open the full list</NuxtLink>
      </AppButton>
    </div>
  </AppBottomSheet>
</template>
