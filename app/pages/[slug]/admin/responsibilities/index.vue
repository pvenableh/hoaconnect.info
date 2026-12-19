<script setup lang="ts">
/**
 * Responsibilities (admin, seat, manager) → Board › Who handles what. The page file stays so the old
 * path keeps its middleware and links; the working register is a tab of `/board`. A job's own page
 * (`/admin/responsibilities/:id`) is unchanged.
 */
import { redirectToHandles } from "#core/app/composables/boardRedirect";

definePageMeta({ middleware: ["nav-gate", "subscription", redirectToHandles], layout: "auth" });
</script>
