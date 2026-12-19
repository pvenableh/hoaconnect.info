<script setup lang="ts">
/**
 * Who handles what → Board › Who handles what (docs/plan-community-simple.md §2.4). The page file
 * stays so the old path keeps its middleware and links; the list is a tab of `/board`.
 */
import { redirectToHandles } from "#core/app/composables/boardRedirect";

definePageMeta({ middleware: ["auth", "subscription", redirectToHandles], layout: "auth" });
</script>
