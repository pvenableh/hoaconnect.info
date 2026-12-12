<script setup lang="ts">
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const { isEnabled } = useModules();
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Moderation"
        description="Review what members reported. Hiding a comment or an idea removes it from members."
      />

      <section class="space-y-4" aria-labelledby="moderation-comments">
        <h2 id="moderation-comments" class="type-section t-text">Reported comments</h2>
        <ModerationQueue />
      </section>

      <IdeasIdeaReportsSection v-if="isEnabled('ideas')" />
    </PageContainer>
  </div>
</template>
