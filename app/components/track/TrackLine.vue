<!--
  TrackLine — where a thing stands on its way from an idea to a project
  (docs/spec-decision-track.md, "Slice 3"): five stops, the current one marked,
  each with its sentence. Drawn as AppChartStatusTrack draws a request's steps,
  down the page on a phone and across it from `lg`.

  `facts` is what the server told this viewer (core/shared/track/facts.ts);
  the stops and their words are trackOf's. `here` is the page's own record,
  which is not linked to itself. Nothing to track draws nothing.

  The Board stop links the minutes of the meeting the approval was decided or
  ratified at, when the server told this viewer the meeting's id (whoever runs
  decisions): the page's own approval line is not drawn again.
-->
<script setup lang="ts">
import { hasTrack, trackOf, type TrackApproval, type TrackFacts, type TrackRecord } from "#core/shared/track/stage";

const props = defineProps<{ facts?: TrackFacts | null; here?: TrackRecord["kind"] }>();

const href = useTrackHref();
const track = computed(() => (hasTrack(props.facts) ? trackOf(props.facts) : null));
const linkOf = (record: TrackRecord | null) => (record && record.kind !== props.here ? href(record) : null);

const { buildOrgPath } = useOrgNavigation();
const presentationsBase = usePresentationsBase();
const minutesHref = computed(() => {
  const a = props.facts?.approval as TrackApproval | { withheld: true } | null | undefined;
  if (!a || "withheld" in a || a.status === "pending" || !a.meeting?.id) return null;
  return buildOrgPath(`${presentationsBase.meetings()}/${a.meeting.id}/minutes`);
});
</script>

<template>
  <section v-if="track" class="ios-card p-4 sm:p-5" aria-label="Where this stands" data-testid="track-line">
    <ol class="track grid lg:grid-cols-5">
      <li
        v-for="stage in track.stages"
        :key="stage.key"
        class="track__stop relative flex gap-3 lg:flex-col lg:items-center lg:gap-2 lg:text-center min-w-0"
        :class="[`track__stop--${stage.state}`]"
        :aria-current="stage.state === 'current' ? 'step' : undefined"
        :data-stage="stage.key"
        :data-state="stage.state"
      >
        <span class="track__dot relative z-[1] block size-5 shrink-0 rounded-full border-2" aria-hidden="true" />
        <div class="min-w-0 pb-4 lg:pb-0 lg:px-1">
          <NuxtLink v-if="linkOf(stage.record)" :to="linkOf(stage.record)!" class="type-micro t-accent-app underline">
            {{ stage.label }}<span v-if="stage.state === 'current'" class="sr-only"> (where it is now)</span>
          </NuxtLink>
          <span v-else class="type-micro" :class="stage.state === 'ahead' || stage.state === 'skipped' ? 't-text-muted' : 't-text'">
            {{ stage.label }}<span v-if="stage.state === 'current'" class="sr-only"> (where it is now)</span>
          </span>
          <p class="text-sm break-words" :class="stage.state === 'current' ? 't-text' : 't-text-muted'">
            {{ stage.sentence }}
            <NuxtLink v-if="stage.key === 'board' && minutesHref" :to="minutesHref" class="t-accent-app underline" data-testid="track-minutes">The minutes</NuxtLink>
          </p>
        </div>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.track__dot {
  border-color: var(--theme-border);
  background: var(--theme-bg-elevated);
}
.track__stop--done .track__dot {
  border-color: var(--chart-1);
  background: var(--chart-1);
}
.track__stop--current .track__dot {
  border-color: var(--chart-1);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--chart-1) 22%, transparent);
}

/* The line from each stop to the next: down on a phone, across from lg. */
.track__stop:not(:last-child)::before {
  content: "";
  position: absolute;
  left: 9px;
  top: 20px;
  bottom: 0;
  width: 2px;
  background: color-mix(in srgb, var(--theme-text-muted) 22%, transparent);
}
@media (min-width: 1024px) {
  .track__stop:not(:last-child)::before {
    left: calc(50% + 14px);
    right: calc(-50% + 14px);
    top: 9px;
    bottom: auto;
    width: auto;
    height: 2px;
  }
}
/* Walked: the line behind a stop that is past is filled. */
.track__stop--done:not(:last-child)::before,
.track__stop--skipped:not(:last-child)::before {
  background: var(--chart-1);
}
</style>
