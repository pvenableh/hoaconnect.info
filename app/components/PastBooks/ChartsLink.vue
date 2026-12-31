<!--
  From a past year to its charts on Finances. Shown to whoever may open
  Finances (the nav registry's answer, as the page's own gate reads it).
-->
<script setup lang="ts">
import { routeAllowed } from "#core/shared/nav/registry";

const props = defineProps<{ year: number }>();
const nav = useNavContext();
const { buildOrgPath } = useOrgNavigation();
const shown = computed(() => routeAllowed("/finances", nav.ctx.value));
</script>

<template>
  <AppButton v-if="shown" as-child variant="outline" size="sm">
    <NuxtLink :to="buildOrgPath(`/finances?year=${props.year}`)" data-testid="past-charts">See Where the Money Went</NuxtLink>
  </AppButton>
</template>
