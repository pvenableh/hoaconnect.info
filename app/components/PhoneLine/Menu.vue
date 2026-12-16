<!--
  PhoneLineMenu — "What callers hear after your greeting" (docs/spec-phone-line.md
  §14.5): the choices by key, each with what it does or why it does not ring,
  the always-there "No key pressed" line and Add a choice (hidden at nine).
-->
<script setup lang="ts">
import { menuLine } from "#core/app/composables/usePhoneLine";
import type { PhoneEntry } from "#core/shared/phone/types";

defineProps<{ entries: PhoneEntry[] }>();
const emit = defineEmits<{ add: []; edit: [entry: PhoneEntry] }>();
const { buildOrgPath } = useOrgNavigation();

/** A person with no number: open that member; a seat's holder is found among the members. */
const memberLink = (e: PhoneEntry) => buildOrgPath(e.target.kind === "member" && e.target.memberId ? `/admin/members/${e.target.memberId}` : "/admin/members");
</script>

<template>
  <section id="phone-menu" class="space-y-3" aria-labelledby="phone-menu-title" data-testid="phone-menu">
    <div>
      <h2 id="phone-menu-title" class="type-section t-text">Menu</h2>
      <p class="type-meta t-text-muted">What callers hear after your greeting.</p>
    </div>
    <AppGroupedList as="ul" aria-label="Menu choices">
      <li v-for="e in entries" :key="e.id" :data-entry="e.id" :data-reach="e.active ? e.reach : 'off'">
        <AppGroupedRow button :title="`${e.key} · ${e.label}`" :trailing="e.active ? undefined : 'Off'" @click="emit('edit', e)" />
        <div class="px-4 pb-3 -mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p
            class="type-meta min-w-0"
            :class="menuLine(e).tone === 'warn' ? 'text-warning' : 't-text-muted'"
            :data-line="menuLine(e).tone"
          >{{ menuLine(e).text }}</p>
          <NuxtLink
            v-if="menuLine(e).action === 'add_number'"
            :to="memberLink(e)"
            class="type-meta underline underline-offset-2 t-text-secondary"
            data-add-number
          >Add number</NuxtLink>
        </div>
      </li>
      <li class="px-4 py-3">
        <p class="type-meta t-text-muted" data-testid="phone-no-key">No key pressed: takes a message for the admins</p>
      </li>
      <li v-if="entries.length < 9">
        <AppGroupedRow button accent icon="lucide:plus" title="Add a choice" data-add-choice @click="emit('add')" />
      </li>
      <li v-else class="px-4 py-3">
        <p class="type-meta t-text-muted" data-testid="phone-menu-full">All nine keys are in use</p>
      </li>
    </AppGroupedList>
  </section>
</template>
