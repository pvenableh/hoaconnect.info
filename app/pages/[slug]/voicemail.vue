<script setup lang="ts">
// Voicemail (docs/spec-phone-line.md §14.1, §14.9): what the signed-in person
// may hear from the community's phone line. Not in the nav; it opens from the
// bell and the email, and is linked from the admin page.
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});
</script>

<template>
  <PagesVoicemailPage />
</template>
