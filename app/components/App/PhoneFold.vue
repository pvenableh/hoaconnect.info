<!--
  AppPhoneFold — content that a phone puts behind a disclosure (plan §3.4, rule 2:
  charts move below the list or behind "Summary").

  From 640 px up the slot is shown as it was, no disclosure. Below that it is a
  closed "Summary" row; the slot is mounted only once opened. Server and first
  client render are the desktop shape, and a phone folds on mount, so hydration
  agrees.
-->
<script setup lang="ts">
const props = withDefaults(defineProps<{ label?: string }>(), { label: "Summary" });

// The app's one width decision (useWidthClass): SSR and hydration say `wide`, so the
// server's markup and the first client render agree, and a phone folds after.
const { isCompact: phone } = useWidthClass();
const open = ref(false);
</script>

<template>
  <div v-if="!phone" class="contents"><slot /></div>
  <div v-else class="phone-fold">
    <AppButton
      variant="ghost"
      class="phone-fold__head ios-card"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="type-section">{{ props.label }}</span>
      <Icon :name="open ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="size-4" />
    </AppButton>
    <div v-if="open" class="phone-fold__body"><slot /></div>
  </div>
</template>

<style scoped>
.phone-fold__head {
  display: flex;
  width: 100%;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  padding: 0 1rem;
}
.phone-fold__body {
  display: grid;
  gap: 1rem;
  margin-top: 1rem;
}
</style>
