<script setup lang="ts">
/**
 * Governing documents list → Library › Governing documents (docs/plan-community-simple.md §2.3). The
 * page file stays so the old path keeps its middleware and links; its review, audit, upload and
 * search pages stay where they are, reached from the tab.
 */
import { redirectToGoverning } from "#core/app/composables/libraryRedirect";

definePageMeta({
  middleware: ["auth", "subscription", redirectToGoverning],
  layout: "auth",
});
</script>
