<!--
  QuestionsLine — one line under the month check line: "2 finance questions wait for you", which opens Past
  Years (docs/spec-past-books.md §14.5). Read after the figures are up and never awaited by the page. Shows
  nothing while loading, when nothing waits, or when the read fails.
-->
<script setup lang="ts">
/** `board`: the board view of Finances. Owners never see it, and nothing is read for them. */
const props = defineProps<{ orgId: string; board: boolean }>();
const { buildOrgPath } = useOrgNavigation();

const count = ref(0);
async function read() {
  const orgId = props.orgId;
  count.value = 0;
  if (!props.board) return;
  try {
    const r = await $fetch<{ waiting?: string[] }>("/api/org/past-books/questions", { query: { orgId } });
    if (orgId === props.orgId) count.value = r.waiting?.length ?? 0;
  } catch {
    // Nothing is said: Past Years and the bell are the other ways in.
  }
}
onMounted(read);
watch(() => [props.orgId, props.board], read);
</script>

<template>
  <NuxtLink v-if="board && count" :to="buildOrgPath('/admin/past-years')" class="ios-card w-full p-3 flex items-center gap-3 text-left" data-testid="questions-line">
    <Icon name="lucide:message-circle-question" class="w-5 h-5 shrink-0 t-text-muted" aria-hidden="true" />
    <span class="flex-1 type-body">{{ count === 1 ? "1 finance question waits for you" : `${count} finance questions wait for you` }}</span>
    <Icon name="lucide:chevron-right" class="w-4 h-4 t-text-muted" aria-hidden="true" />
  </NuxtLink>
</template>
