<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    organizationId: string | null;
    isBoard?: boolean;
    isMember?: boolean;
    audienceFilter?: string[];
  }>(),
  { isBoard: false, isMember: true, audienceFilter: () => ["all"] }
);

const { items, isLoading, fetchFeed } = useActivityFeed();

const KIND_TABS = [
  { value: "all", label: "All" },
  { value: "announcement", label: "Announcements" },
  { value: "meeting", label: "Meetings" },
  { value: "document", label: "Documents" },
  { value: "poll", label: "Decisions" },
  { value: "request", label: "My Requests" },
];
const activeKind = ref<string>("all");

const filtered = computed(() =>
  activeKind.value === "all"
    ? items.value
    : items.value.filter((i) => i.kind === activeKind.value)
);

onMounted(() => fetchFeed(props.audienceFilter));
watch(
  () => props.audienceFilter,
  () => fetchFeed(props.audienceFilter),
  { deep: true }
);
</script>

<template>
  <div class="space-y-4">
    <AppTabLine v-model="activeKind" :items="KIND_TABS" label="Feed" />

    <div v-if="isLoading" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

    <div v-else-if="filtered.length" class="space-y-3 md:space-y-4">
      <div
        v-for="item in filtered"
        :key="item.id"
        class="stagger-item"
      >
        <FeedItem
          :item="item"
          :organization-id="organizationId"
          :is-board="isBoard"
          :is-member="isMember"
        />
      </div>
    </div>

    <AppEmptyState
      v-else
      icon="lucide:newspaper"
      title="Nothing in the feed yet"
      description="Announcements, meetings, documents and decisions show up here."
    />
  </div>
</template>
