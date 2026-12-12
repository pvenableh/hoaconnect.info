<script setup lang="ts">
// AppUpdatePrompt — "a new version is available" banner.
//
// Driven by useAppVersion() (singleton poller in core). When a newer deployment is
// detected, a glass card springs up bottom-center offering a one-tap refresh. The
// poller is inert in dev/SSR, so this renders nothing there. Reduced-motion users get
// the card without the spring (CSS media query below).
const { updateAvailable, version, dismissed, reloadForUpdate } = useAppVersion();

// Detection lives in the app-update plugin so it runs for the whole session, not
// just while this banner is mounted — a backgrounded PWA has to be able to
// update itself on a screen where the banner never rendered.
//
// `dismissed` is shared state, not local: waving the banner away should stick
// across route changes (this component remounts), and the plugin clears the
// decision by reloading when the user next backgrounds the app.
const show = computed(() => updateAvailable.value && !dismissed.value);

// POST-REFRESH HANDOFF. Tapping Refresh does a full document navigation, so the
// tab comes back on the new bundle with the new baked `appVersion`. If that
// crossed a release LINE (MAJOR.MINOR), <AppWhatsNew> — mounted right beside
// this banner in the layout — finds its stored marker stale and opens once,
// unprompted. That is the whole wiring: this component asks for the refresh, the
// sheet justifies it.
//
// Deliberately NOT a link on this banner. The note worth reading is the one for
// the version you are ABOUT to get, and this bundle only carries notes for the
// version it already is — a link here could only show the old release.
// A patch-only deploy (same line) correctly shows nothing at all.
</script>

<template>
  <Teleport to="body">
    <Transition name="update-prompt">
      <div
        v-if="show"
        class="app-update-prompt glass-surface glass-surface--strong"
        role="status"
        aria-live="polite"
      >
        <span class="app-update-prompt__icon" aria-hidden="true">
          <Icon name="i-lucide-sparkles" class="size-4" />
        </span>
        <div class="app-update-prompt__copy">
          <p class="app-update-prompt__title">A new version is available</p>
          <p class="app-update-prompt__sub">Refresh to get the latest — v{{ version }}</p>
        </div>
        <div class="app-update-prompt__actions">
          <AppButton type="button" size="sm" class="text-[0.8125rem] font-semibold" @click="reloadForUpdate()">Refresh</AppButton>
          <AppButton
            type="button"
            variant="ghost"
            size="sm"
            class="text-[0.8125rem] font-semibold text-[var(--theme-text-secondary)] hover:text-[var(--theme-text-primary)]"
            aria-label="Dismiss"
            @click="dismissed = true"
          >
            Later
          </AppButton>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.app-update-prompt {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  /* Sit above the floating dock + iOS home indicator (dock is bottom-center). */
  bottom: calc(env(safe-area-inset-bottom, 0px) + 6rem);
  z-index: 70;
  display: flex;
  align-items: center;
  gap: 0.875rem;
  width: min(28rem, calc(100vw - 2rem));
  padding: 0.75rem 0.875rem 0.75rem 1rem;
  border-radius: 1rem;
  color: var(--theme-text-primary);
}

.app-update-prompt__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  flex-shrink: 0;
  border-radius: 9999px;
  color: var(--theme-accent-primary);
  background: color-mix(in srgb, var(--theme-accent-primary) 14%, transparent);
}

.app-update-prompt__copy {
  min-width: 0;
  flex: 1;
}

.app-update-prompt__title {
  font-weight: 600;
  font-size: 0.875rem;
  line-height: 1.2;
}

.app-update-prompt__sub {
  font-size: 0.75rem;
  line-height: 1.3;
  color: var(--theme-text-secondary);
  margin-top: 0.0625rem;
}

.app-update-prompt__actions {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  flex-shrink: 0;
}

/* Spring up from below; the slide-over stack uses the same --spring curve. */
.update-prompt-enter-active {
  transition: transform 420ms var(--spring),
    opacity 320ms ease;
}
.update-prompt-leave-active {
  transition: transform 240ms var(--spring-out),
    opacity 200ms ease;
}
.update-prompt-enter-from,
.update-prompt-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(1.5rem);
}

@media (prefers-reduced-motion: reduce) {
  .update-prompt-enter-active,
  .update-prompt-leave-active {
    transition: opacity 160ms ease;
  }
  .update-prompt-enter-from,
  .update-prompt-leave-to {
    transform: translateX(-50%);
  }
}
</style>
