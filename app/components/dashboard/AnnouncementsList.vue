<script setup lang="ts">
import type { HoaAnnouncement } from "#core/types/directus"

const props = defineProps<{
  announcements: HoaAnnouncement[]
  maxItems?: number
}>()

const displayedAnnouncements = computed(() => {
  const max = props.maxItems || 5
  return props.announcements.slice(0, max)
})

const getTypeIcon = (type: string | null | undefined) => {
  const icons: Record<string, string> = {
    urgent: "heroicons:exclamation-triangle",
    maintenance: "heroicons:wrench-screwdriver",
    event: "heroicons:calendar",
    reminder: "heroicons:bell",
    general: "heroicons:megaphone",
  }
  return icons[type || "general"] || icons.general
}

const getTypeColor = (type: string | null | undefined) => {
  const colors: Record<string, string> = {
    urgent: "text-red-600 bg-red-50",
    maintenance: "text-amber-600 bg-amber-50",
    event: "text-blue-600 bg-blue-50",
    reminder: "text-purple-600 bg-purple-50",
    general: "t-text-secondary t-bg-subtle",
  }
  return colors[type || "general"] || colors.general
}

const formatDate = (dateString: string | null | undefined) => {
  if (!dateString) return ""
  return new Date(dateString).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })
}
</script>

<template>
  <section class="space-y-2">
    <div class="flex items-center justify-between px-1">
      <div>
        <h2 class="type-section">Announcements</h2>
        <p class="type-meta">Latest community updates</p>
      </div>
      <Icon name="heroicons:megaphone" class="h-5 w-5 text-muted-foreground" />
    </div>
    <AppGroupedList
      :empty="displayedAnnouncements.length === 0"
      empty-icon="heroicons:megaphone"
      empty-title="No announcements yet"
    >
      <div
        v-for="announcement in displayedAnnouncements"
        :key="announcement.id"
        class="flex items-start gap-3 px-4 py-3"
      >
        <div
          class="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center"
          :class="getTypeColor(announcement.announcement_type)"
        >
          <Icon :name="getTypeIcon(announcement.announcement_type)" class="h-4 w-4" />
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <h3 class="type-card truncate">{{ announcement.title }}</h3>
            <span
              v-if="announcement.is_pinned"
              class="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded"
            >
              Pinned
            </span>
          </div>
          <p
            v-if="announcement.content"
            class="type-meta line-clamp-2 mt-1"
            v-html="announcement.content"
          />
          <p class="type-meta mt-1">
            {{ formatDate(announcement.publish_date || announcement.date_created) }}
          </p>
        </div>
      </div>
    </AppGroupedList>
  </section>
</template>
