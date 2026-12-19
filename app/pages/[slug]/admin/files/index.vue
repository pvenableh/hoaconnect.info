<script setup lang="ts">
/**
 * Storage → Library › Files (docs/plan-community-simple.md §2.3). Admin only, as before; the page
 * file stays so the old path keeps its middleware and links.
 */
import { redirectToFiles } from "#core/app/composables/libraryRedirect";

definePageMeta({
  middleware: ["admin", "subscription", redirectToFiles],
  layout: "auth",
});
</script>
