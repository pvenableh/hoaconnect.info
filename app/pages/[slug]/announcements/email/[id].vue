<script setup lang="ts">
/**
 * Public "view this email on the web" page.
 *
 *   /{org-slug}/announcements/email/{web_slug-or-id}
 *
 * The org slug scopes the lookup (so web_slugs only need to be unique per org);
 * the id always works as a fallback. We resolve the friendly ref to a concrete
 * email id, then render the standalone email document in a full-viewport iframe
 * so its own styles stay isolated from the app shell.
 *
 * On top, a thin bar (W2.3): the subject, and Back when you came here from
 * the app (the feed's email cards link here), since this page has no shell.
 *
 * Only an email someone made public opens for anyone with the link. For any
 * other, a signed-out visitor is sent to sign in and comes back here; nothing
 * about the email (its subject, or whether it exists) is shown first.
 */
import { onMounted, ref } from "vue";

definePageMeta({
  layout: false,
});

const route = useRoute();
const orgSlug = computed(() => String(route.params.slug || ""));
const ref_ = computed(() => String(route.params.id || ""));

const { data, error } = await useFetch<{ id: string; subject: string }>(
  "/api/email/resolve",
  { query: { org: orgSlug, ref: ref_ } }
);

if (error.value?.statusCode === 401) {
  await navigateTo(`/auth/login?redirect=${encodeURIComponent(route.path)}`, { replace: true });
} else if (error.value || !data.value?.id) {
  throw createError({ statusCode: 404, statusMessage: "Email not found" });
}

// Back only when there is somewhere in the app to go back to: someone who
// opened the link from a mail client has no history here. Read after mount, so
// the server's markup and the first client render agree.
const router = useRouter();
const canGoBack = ref(false);
onMounted(() => {
  canGoBack.value = typeof window.history.state?.back === "string";
});

const viewUrl = computed(() => (data.value?.id ? `/api/email/view/${data.value.id}` : ""));

useHead({
  title: data.value?.subject || "Email",
  meta: [{ name: "robots", content: "noindex" }],
});
</script>

<template>
  <div class="email-web-view">
    <header class="email-web-view__bar t-bg-elevated border-b t-border" data-testid="email-web-bar">
      <AppButton
        v-if="canGoBack"
        variant="ghost"
        size="icon"
        class="size-11 shrink-0"
        aria-label="Back"
        data-testid="email-web-back"
        @click="router.back()"
      >
        <Icon name="lucide:chevron-left" class="size-5" />
      </AppButton>
      <!-- allow-page-h1: a public page with no shell (layout: false); the email's subject -->
      <h1 class="type-card truncate min-w-0" :class="canGoBack ? '' : 'pl-3'">{{ data?.subject }}</h1>
    </header>
    <iframe v-if="viewUrl" :src="viewUrl" title="Email" frameborder="0" />
  </div>
</template>

<style scoped>
.email-web-view {
  position: fixed;
  inset: 0;
  background: #ffffff;
}
.email-web-view {
  display: flex;
  flex-direction: column;
}
.email-web-view__bar {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex-shrink: 0;
  min-height: 3rem;
  padding: env(safe-area-inset-top) 0.75rem 0 0.25rem;
}
.email-web-view iframe {
  width: 100%;
  flex: 1;
  min-height: 0;
  border: 0;
  animation: email-fade-in var(--motion-page, 300ms) ease both;
}
@keyframes email-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .email-web-view iframe {
    animation: none;
  }
}
</style>
