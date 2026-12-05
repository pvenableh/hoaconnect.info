<script setup lang="ts">
// Every member reads the reports the board published for owners; the module
// gate (financial_reports) is module.global's. The comment lives here, not in
// <template>: a leading comment node makes the page multi-root.
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesMemberFinancialsPage />
</template>
