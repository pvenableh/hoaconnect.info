<!--
  GuideHandoffButtons — the two one-page sheets (docs/spec-guides.md §5).
  Downloads only. Each shows to the people its route lets in.
-->
<script setup lang="ts">
const { orgId, load, contextFor } = useGuides();
onMounted(() => void load());

const ctx = computed(() => contextFor("ways-to-pay"));
const is = (...who: string[]) => !!ctx.value?.audience.some((a) => who.includes(a));
const forBookkeeper = computed(() => !!ctx.value && (ctx.value.setup === "B" || ctx.value.setup === "C") && is("admin", "manager", "bookkeeper"));
const forBoard = computed(() => is("admin", "board"));
const href = (which: "bookkeeper" | "board") => `/api/org/money/handoff/${which}.pdf?orgId=${encodeURIComponent(orgId.value ?? "")}`;
</script>

<template>
  <div v-if="forBookkeeper || forBoard" class="flex flex-wrap gap-2" data-testid="handoff-sheets">
    <AppButton v-if="forBookkeeper" as="a" :href="href('bookkeeper')" target="_blank" variant="outline" size="sm">
      <Icon name="lucide:file-text" class="size-4" /> Sheet for Your Bookkeeper
    </AppButton>
    <AppButton v-if="forBoard" as="a" :href="href('board')" target="_blank" variant="outline" size="sm">
      <Icon name="lucide:file-text" class="size-4" /> Sheet for the Board
    </AppButton>
  </div>
</template>
