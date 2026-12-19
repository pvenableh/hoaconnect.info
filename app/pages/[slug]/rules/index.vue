<script setup lang="ts">
/**
 * Rules → Library › House rules (docs/plan-community-simple.md §2.3). The page file stays so the old
 * path keeps its middleware and links; the list is a tab of the documents route.
 */
import { redirectToRules } from "#core/app/composables/libraryRedirect";

definePageMeta({
  middleware: ["auth", "subscription", redirectToRules],
  layout: "auth",
});
</script>
