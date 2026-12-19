<script setup lang="ts">
/**
 * Ideas list → Decisions › Ideas (docs/plan-community-simple.md §2.2). The page file stays so the old
 * path keeps its middleware and links; the list is the first tab of `/polls`. The query rides along
 * (`?share=1` from a page's ideas block still opens the share sheet).
 */
import { ideasListTarget } from "#core/shared/nav/decisions-redirect";

definePageMeta({
  middleware: [
    "auth",
    "subscription",
    (to) => navigateTo(ideasListTarget(to.params.slug as string | undefined, to.query), { replace: true }),
  ],
  layout: "auth",
});
</script>

<template><div /></template>
