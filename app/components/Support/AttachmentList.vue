<script setup lang="ts">
// A support message's attachments. Every link goes through
// /api/support/attachments/:messageId/:fileId, which checks the viewer may see
// the message; raster images show as thumbnails that open large in a sheet
// (AppPhotoSheet, W2.4), everything else downloads.
import { INLINE_ATTACHMENT_TYPES, formatBytes } from "#core/shared/support/attachments";

const props = defineProps<{ attachments?: Array<{ id: string; name: string; type: string; size: number; url: string }> }>();

const images = computed(() => (props.attachments ?? []).filter((a) => INLINE_ATTACHMENT_TYPES.has(a.type)));
const photos = computed(() => images.value.map((a) => ({ src: a.url, alt: a.name })));
const viewing = ref(false);
const viewIndex = ref(0);
const view = (id: string) => {
  viewIndex.value = Math.max(0, images.value.findIndex((a) => a.id === id));
  viewing.value = true;
};
</script>

<template>
  <ul v-if="attachments?.length" class="mt-3 flex flex-wrap gap-2">
    <li v-for="a in attachments" :key="a.id">
      <a
        v-if="INLINE_ATTACHMENT_TYPES.has(a.type)"
        :href="a.url"
        class="ios-press block overflow-hidden rounded-lg border border-[var(--theme-border-primary)]"
        :title="`${a.name} · ${formatBytes(a.size)}`"
        :aria-label="`View ${a.name}`"
        data-testid="support-attachment-image"
        @click.prevent="view(a.id)"
      >
        <img :src="a.url" :alt="a.name" loading="lazy" class="h-24 w-32 object-cover" />
      </a>
      <a
        v-else
        :href="a.url"
        :download="a.name"
        class="flex items-center gap-1.5 rounded-full border border-[var(--theme-border-primary)] px-3 py-1 type-micro t-text hover:underline"
      >
        <Icon :name="a.type === 'application/pdf' || a.type.startsWith('text/') ? 'lucide:file-text' : 'lucide:file'" class="size-3.5 t-text-muted" />
        <span class="max-w-[14rem] truncate">{{ a.name }}</span>
        <span class="t-text-muted">{{ formatBytes(a.size) }}</span>
      </a>
    </li>
  </ul>
  <AppPhotoSheet v-if="images.length" v-model:open="viewing" v-model:index="viewIndex" :photos="photos" title="Attachments" />
</template>
