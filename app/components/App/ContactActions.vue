<!--
  AppContactActions — Call · Text · Email for a person on a record
  (docs/plan-ux-rollout.md W5.4, 2.9 "Records"): `tel:`, `sms:` and `mailto:`
  links drawn as buttons, each named for the person ("Call Dana Whitfield").
  A verb with nothing to reach is left out; with none, nothing renders. The
  `#after` slot takes a further verb of the same shape (a vendor's Website).

    <AppContactActions :name="member.name" :phone="member.phone" :email="member.email" />
-->
<script setup lang="ts">
import { contactLinks } from "./contact-actions";

const props = defineProps<{
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}>();

const links = computed(() => contactLinks(props));
</script>

<template>
  <div v-if="links.length || $slots.after" class="app-contact-actions" data-testid="contact-actions">
    <AppButton
      v-for="l in links"
      :key="l.verb"
      variant="outline"
      size="sm"
      as="a"
      :href="l.href"
      :aria-label="l.aria"
      :data-testid="`contact-${l.verb}`"
    >
      <Icon :name="l.icon" class="size-4 mr-1.5" aria-hidden="true" />{{ l.label }}
    </AppButton>
    <slot name="after" />
  </div>
</template>

<style scoped>
.app-contact-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.app-contact-actions :deep(a) {
  min-height: 44px;
}
</style>
