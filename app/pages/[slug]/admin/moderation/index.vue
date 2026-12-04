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
      <div>
        <h1 class="text-2xl font-semibold t-text">Moderation</h1>
        <p class="text-sm t-text-muted mt-0.5">
          Review what members reported. Hiding a comment or an idea removes it from members.
        </p>
      </div>

      <section class="space-y-4" aria-labelledby="moderation-comments">
        <h2 id="moderation-comments" class="type-section t-text">Reported comments</h2>
        <ModerationQueue />
      </section>

      <IdeasIdeaReportsSection v-if="isEnabled('ideas')" />
    </PageContainer>
  </div>
</template>
