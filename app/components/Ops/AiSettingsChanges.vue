<!--
  OpsAiSettingsChanges — who changed a community's assistant settings, when,
  and from what to what (docs/plan-ai-access.md §2.21). One community when
  `orgId` is given (its console page), every community otherwise.
-->
<script setup lang="ts">
import { settingsChangeLines } from "#core/shared/ai/activity";
import { shortDate } from "#core/shared/ops/format";

const props = defineProps<{ orgId?: string }>();

const { data, error, pending } = await useFetch<{ changes: any[] }>("/api/ops/ai-settings-changes", {
  query: computed(() => (props.orgId ? { org: props.orgId } : {})),
});
const changes = computed(() => data.value?.changes ?? []);
</script>

<template>
  <section class="ios-card" data-ai-settings-changes>
    <h2 class="type-card t-text px-4 pt-4">Assistant settings changes</h2>
    <p v-if="error" class="type-meta px-4 py-3">Couldn't load the changes.</p>
    <p v-else-if="pending && !data" class="type-meta px-4 py-3">Loading…</p>
    <!-- allow-bare-empty: a one-line note under the card's own heading. -->
    <p v-else-if="!changes.length" class="type-meta px-4 py-3">No changes recorded yet.</p>
    <ul v-else class="divide-y t-border">
      <li v-for="c in changes" :key="c.id" class="px-4 py-3">
        <p v-for="line in settingsChangeLines(c.kind, c.before, c.after)" :key="line" class="type-meta t-text">
          <template v-if="c.member">{{ c.member }} · </template>{{ line }}
        </p>
        <p class="type-micro t-text-muted">
          {{ [orgId ? "" : c.community, c.actor, shortDate(c.date)].filter(Boolean).join(" · ") }}
        </p>
      </li>
    </ul>
  </section>
</template>
