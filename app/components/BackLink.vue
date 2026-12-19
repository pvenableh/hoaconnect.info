<script setup lang="ts">
/**
 * One back affordance across the app. Pass an org-aware `to`
 * (useOrgNavigation().buildOrgPath()).
 *
 * In the workspace (an `<AppHeaderOutlet>` is listening) it draws nothing: it
 * hands its target to the top bar, whose leading capsule turns into a back
 * chevron (App/Nav.vue), so nothing in the page moves when it appears. It is
 * for a detail page with no `<AppPageHeader back-to>` — one that draws its own
 * header (requests), or the loading and not-found states before the header
 * exists. Outside the shell it is the small muted link it always was.
 */
interface Props {
  to: string;
  label: string;
}

const props = defineProps<Props>();

const { hasOutlet, setPageBack, clearPageBack } = usePageTitle();

onMounted(() => {
  watch(
    () => [props.to, props.label, hasOutlet.value] as const,
    ([to, label, outlet], prev) => {
      if (prev && prev[0] !== to) clearPageBack(prev[0]);
      if (outlet) setPageBack(to, label);
    },
    { immediate: true }
  );
});
onBeforeUnmount(() => clearPageBack(props.to));
</script>

<template>
  <NuxtLink
    v-if="!hasOutlet"
    class="type-micro inline-flex items-center gap-1 t-text-muted hover:t-text transition-colors"
    :to="to"
  >
    <Icon name="lucide:chevron-left" class="w-3.5 h-3.5" />
    {{ label }}
  </NuxtLink>
</template>
