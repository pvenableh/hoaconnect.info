<!--
  Setup › Board: who sits on the board, and since when.

  The board's terms, edited in place (MembersBoardTerms, the same editor as on
  the Board page): add a seat with its office and start date, so the record of
  who decided what is right from the first day. Meetings, rules and the rest of
  the board's work are on Community › Board.
-->
<script setup lang="ts">
const { selectedOrgId } = await useSelectedOrg();
const frame = ref<{ refresh: () => Promise<void> } | null>(null);
// The editor reads the terms under this same key; when they change, the step's "done" is re-read.
const { data: terms } = await useBoardTerms(computed(() => selectedOrgId.value ?? ""));
watch(terms, () => frame.value?.refresh(), { deep: true });
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="board"
    title="Board"
    description="Seat your board: each director's office and the date their term began. Optional for going live, and worth doing first."
  >
    <!-- Browser-only: the editor reads its terms in the browser, so a server copy drew it empty. -->
    <ClientOnly>
      <MembersBoardTerms v-if="selectedOrgId" :org-id="selectedOrgId" />
    </ClientOnly>
  </SetupStepFrame>
</template>
