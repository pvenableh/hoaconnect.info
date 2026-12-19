<script setup lang="ts">
/**
 * Ledger (admin) → Board › Ledger. The page file stays so the old path keeps its middleware and
 * links; the board's ledger is a tab of `/board`.
 */
import { redirectToLedger } from "#core/app/composables/boardRedirect";

definePageMeta({ middleware: ["auth", "subscription", redirectToLedger], layout: "auth" });
</script>
