<script setup lang="ts">
/**
 * Board (docs/plan-community-simple.md §2.4): Roster · Who handles what · Ledger, `?tab=`. A WORKSPACE
 * page inside the auth layout chrome. Each tab is gated by the registry entries it is made from
 * (`tabsOf`), so no nav-gate here: the hub opens while any tab does (module.global's `boardRouteOpen`)
 * and goes home when none does.
 */
definePageMeta({ middleware: ["auth", "subscription"], layout: "auth" });
</script>

<template>
  <BoardHub />
</template>
