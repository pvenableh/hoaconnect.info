<script setup lang="ts">
/**
 * Ledger → Board › Ledger (docs/plan-community-simple.md §2.4). The page file stays so the old path
 * keeps its middleware and links; the owner-facing ledger is a tab of `/board`.
 */
import { redirectToLedger } from "#core/app/composables/boardRedirect";

definePageMeta({ middleware: ["auth", "subscription", "nav-gate", redirectToLedger], layout: "auth" });
</script>
