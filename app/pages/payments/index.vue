<script setup lang="ts">
// Payments lives at /<community>/payments. This address stays so old links,
// bookmarks and Stripe return URLs still land: it forwards to the member's own
// community (query kept), or home when there is none.
const { activeHoa } = useActiveHoa();
const { currentOrg } = await useSelectedOrg();
const slug = (activeHoa.value as { slug?: string } | null)?.slug ?? currentOrg.value?.organization?.slug;
await navigateTo({ path: slug ? `/${slug}/payments` : "/", query: useRoute().query }, { replace: true });

definePageMeta({
  layout: "auth",
  middleware: ["auth", "subscription"],
});
</script>

<template>
  <div class="flex justify-center py-12"><div class="spinner-ios" /></div>
</template>
