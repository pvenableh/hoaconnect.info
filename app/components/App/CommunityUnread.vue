<script setup lang="ts">
/**
 * The person's communities could not be read, twice over: the page below has
 * nothing to show, and an empty list must not read as "nothing here".
 * Nothing shows while there is a community, or while the first retry
 * (plugins/org-slug-sync.client.ts) may still bring one.
 */
const props = defineProps<{ signedIn: boolean; hasCommunity: boolean; failures: number; busy?: boolean }>();
defineEmits<{ retry: [] }>();
const show = computed(() => props.signedIn && !props.hasCommunity && props.failures > 1);
</script>

<template>
  <div v-if="show" role="alert" class="flex flex-wrap items-center justify-center gap-3 px-4 py-3 text-center text-sm" data-testid="community-unread">
    <span>We couldn't load your community just now, so this page is empty. Nothing has been lost.</span>
    <Button size="sm" variant="outline" :disabled="busy" @click="$emit('retry')">Try Again</Button>
  </div>
</template>
