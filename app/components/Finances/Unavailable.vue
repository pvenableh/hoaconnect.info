<script setup lang="ts">
import { failureReason, isRefusal } from "#core/shared/failure-reason";

/**
 * The "this page isn't available" card on the money pages. A refusal (the server said no)
 * shows the reason and a way back to Finances; only a real load failure offers Try again.
 */
const { buildOrgPath } = useOrgNavigation();
const props = defineProps<{ icon: string; title: string; error: unknown; backHome?: boolean }>();
const emit = defineEmits<{ retry: [] }>();

const refused = computed(() => isRefusal(props.error));
const reason = computed(() => failureReason(props.error, "Check your connection and try again."));
</script>

<template>
  <div class="ios-card">
    <AppEmptyState :icon="icon" :title="title" :description="reason" size="sm">
      <template #actions>
        <AppButton v-if="!refused" variant="outline" @click="emit('retry')">Try again</AppButton>
        <NuxtLink v-else-if="backHome !== false" :to="buildOrgPath('/finances')" class="underline text-sm">Back to Finances</NuxtLink>
      </template>
    </AppEmptyState>
  </div>
</template>
