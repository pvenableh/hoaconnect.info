<script setup lang="ts">
// Marketing layout — the public front door at the apex (hoaconnect.info).
//
// Owns the <html> theme class for marketing routes the same way layouts/auth.vue
// does for the workspace. The page wears a real look, Modern or Classic, the
// ones a community's own site can wear (`.theme-modern-light` and
// `.theme-classic-light` in core/app/assets/css/theme.css); see useMarketingLook.
//
// Deliberately chromeless: no app header, dock, or sidebar. A visitor here has
// no org context and may not be signed in at all.
useMarketingLook();
</script>

<template>
  <div class="marketing-shell">
    <slot />
  </div>
</template>

<style scoped>
.marketing-shell {
  min-height: 100vh;
  background: var(--theme-bg-primary);
  color: var(--theme-text-primary);
  font-family: var(--theme-body-font);
}
</style>
