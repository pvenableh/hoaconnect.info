<!-- A photo by file id, through the page's own image route. -->
<script setup lang="ts">
import { ACCESS_IMAGE_URL } from "./image-url";

defineProps<{ src?: string }>();
const imageUrl = inject(ACCESS_IMAGE_URL, null);
</script>

<template>
  <img v-if="src && imageUrl" :src="imageUrl(src, 1600)" alt="" loading="lazy" />
</template>
