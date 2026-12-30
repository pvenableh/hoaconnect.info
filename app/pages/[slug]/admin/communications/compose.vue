<script setup lang="ts">
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const route = useRoute();
const emailId = computed(() => route.query.id as string | undefined);
// Optional recipient preset from the Audience tab deep-links.
const audience = computed(() => {
  const a = route.query.audience as string | undefined;
  return a === "owners" || a === "tenants" || a === "all" ? a : undefined;
});
// `?mode=notice`: the plain notice at every width (the list's New ▾ › Quick notice).
const mode = computed(() => (route.query.mode === "notice" ? ("notice" as const) : undefined));
// `?template=<id>`: start a new email from a template (the Templates page's Use).
const template = computed(() => (typeof route.query.template === "string" ? route.query.template : undefined));
// `?start=ai`: a new email in the builder with the AI wizard open (the New email sheet).
const start = computed(() => (route.query.start === "ai" ? ("ai" as const) : undefined));
</script>

<template>
  <PagesEmailComposePage :email-id="emailId" :audience="audience" :mode="mode" :template="template" :start="start" />
</template>
