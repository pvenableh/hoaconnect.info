<!--
  SetupPart — Past Years › Setup (docs/plan-past-years-simpler.md, change 3):
  what is set once a year, the past rates (`Rates`), then what owners see with
  their messages (`Owners`). A helper never gets here.

  An answered question ("It Was an Assessment", "It Was the Dues") arrives with
  a rate: Rates is brought up and its form opens filled in.
-->
<script setup lang="ts">
import type { RateDraft } from "#core/shared/bank/past-questions";

const props = defineProps<{
  orgId: string;
  year: number;
  closed: boolean;
  /** A rate to start the form with. */
  draft?: RateDraft | null;
  /** Owners' messages for this year with no answer yet. */
  waiting: number;
}>();
const emit = defineEmits<{ saved: []; drafted: []; changed: []; rows: [month: string]; counted: [year: number, open: number] }>();

const ratesHeading = ref<HTMLElement | null>(null);
const ownersHeading = ref<HTMLElement | null>(null);
function jumpTo(heading: HTMLElement | null) {
  heading?.scrollIntoView?.({ block: "start" });
  heading?.focus({ preventScroll: true });
}
onMounted(async () => {
  if (!props.draft) return;
  await nextTick();
  jumpTo(ratesHeading.value);
});
const headingClass = "type-section t-text scroll-mt-[calc(var(--app-chrome-h,4rem)+0.5rem)]";
</script>

<template>
  <div class="space-y-4" data-testid="setup-part">
    <p v-if="waiting" class="text-sm t-text" data-testid="setup-waiting">
      <AppButton variant="link" size="sm" class="h-auto min-h-11 sm:min-h-0 p-0" data-testid="jump-owners" @click="jumpTo(ownersHeading)">{{ waiting }} {{ waiting === 1 ? "message from an owner needs" : "messages from owners need" }} an answer</AppButton>
    </p>

    <section class="space-y-4" aria-labelledby="past-rates-heading" data-testid="setup-rates">
      <h2 id="past-rates-heading" ref="ratesHeading" tabindex="-1" :class="headingClass">Rates</h2>
      <PastBooksRates :org-id="orgId" :closed="closed" :draft="draft" @drafted="emit('drafted')" @saved="emit('saved')" />
    </section>

    <section class="space-y-4 pt-2" aria-labelledby="past-owners-heading" data-testid="setup-owners">
      <h2 id="past-owners-heading" ref="ownersHeading" tabindex="-1" :class="headingClass">What owners see</h2>
      <PastBooksOwners
        :key="`owners-${year}`"
        :org-id="orgId"
        :year="year"
        :read-only="false"
        :closed="closed"
        @changed="emit('changed')"
        @rows="(month) => emit('rows', month)"
        @counted="(counted, open) => emit('counted', counted, open)"
      />
    </section>
  </div>
</template>
