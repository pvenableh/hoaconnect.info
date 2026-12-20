<!--
  DecisionsOpenPreflight — what opening a draft fixes, from the preflight
  `POST /api/org/polls/:id/open` answers without confirming (docs/spec-decisions.md,
  "Opening a ballot"). Shared by the decision editor and the board's pipeline;
  the confirm button is the caller's.

  `audience` is who a poll is put to, in words ("every member"); `untilClosed`
  says a poll has no deadline.
-->
<script setup lang="ts">
import type { OpenPreflight } from "#core/shared/decisions/opening";

const props = defineProps<{ preflight: OpenPreflight; audience?: string | null; untilClosed?: boolean }>();

const { buildOrgPath } = useOrgNavigation();
const refusal = computed(() => (!props.preflight.ok && "reason" in props.preflight ? props.preflight : null));
const ballot = computed(() => {
  const p = props.preflight;
  return p.ok && p.kind === "ballot" && "eligibleUnits" in p ? p : null;
});
</script>

<template>
  <div class="space-y-3 text-sm" data-testid="decision-preflight">
    <template v-if="refusal">
      <p class="text-destructive" role="alert">{{ refusal.sentence }}</p>
      <p v-if="refusal.units.length" class="t-text-secondary">Units: {{ refusal.units.map((u) => u.unitNumber ?? "—").join(", ") }}</p>
      <p v-if="refusal.reason === 'partial' || refusal.reason === 'invalid'" class="t-text-muted">
        Set them on the <NuxtLink :to="buildOrgPath('/admin/units')" class="t-accent-app underline">Units</NuxtLink> page.
      </p>
    </template>
    <template v-else-if="!ballot">
      <p class="t-text">{{ (preflight as { options: number }).options }} options, put to {{ audience || "members" }}.</p>
      <p class="t-text-muted">Members it is put to are told, and can vote until {{ untilClosed ? "you close it" : "the deadline" }}.</p>
    </template>
    <template v-else>
      <ul class="space-y-2">
        <li class="flex gap-2"><Icon name="lucide:home" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballot.eligibleUnits }} units on the list, frozen when it opens.</span></li>
        <li class="flex gap-2"><Icon name="lucide:scale" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballot.weightingSentence }}</span></li>
        <li v-if="ballot.totalWarning" class="flex gap-2 text-warning"><Icon name="lucide:alert-triangle" class="size-4 mt-0.5 shrink-0" aria-hidden="true" /><span>{{ ballot.totalWarning }}. Quorum and pass mark are shares of that total.</span></li>
        <li v-if="ballot.ownerWarning" class="flex gap-2 text-warning">
          <Icon name="lucide:alert-triangle" class="size-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{{ ballot.ownerWarning }} ({{ ballot.unitsWithoutOwner.map((u) => u.unitNumber ?? "—").join(", ") }})</span>
        </li>
        <li class="flex gap-2"><Icon name="lucide:gavel" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballot.rulesSentence }}</span></li>
        <li class="flex gap-2"><Icon name="lucide:list" class="size-4 mt-0.5 t-text-muted shrink-0" aria-hidden="true" /><span>{{ ballot.options }} options, locked once it opens.</span></li>
      </ul>
      <p class="t-text-muted">Owners are told it is open. Counts stay hidden from everyone until it closes; a closed ballot cannot be reopened.</p>
    </template>
  </div>
</template>
