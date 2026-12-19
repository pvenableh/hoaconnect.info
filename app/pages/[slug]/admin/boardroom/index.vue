<script setup lang="ts">
/**
 * The Board Room → Meetings (docs/plan-community-simple.md §2.1, package 2.5). The live room opens from the
 * meeting it belongs to, and the whole-association plan is "Plan with the assistant" on the Meetings page. The
 * page file stays so the old path keeps its gate (admin or seat) and its links: an admin lands on
 * `/admin/meetings?plan=1`, a seat on `/meetings?plan=1`.
 */
import { redirectFromBoardroom } from "#core/app/composables/meetingsRedirect";

definePageMeta({
  middleware: ["admin-or-board", "subscription", redirectFromBoardroom],
  layout: "auth",
});
</script>
