<script setup lang="ts">
// The Board Room. Admin/board business: the briefing names other people's
// arrears and other people's requests, and every endpoint under it gates the
// same way (`/api/ai/director/*` → org admins and seated board members).
// A seated board member gets in too (admin-or-board), as the endpoints allow;
// the nav offers it to them through the `boardroom` entry's money:read need.
definePageMeta({
  middleware: ["admin-or-board", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesBoardroomPage />
</template>
