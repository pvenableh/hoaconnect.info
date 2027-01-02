<!--
  ProjectFigures — a project in a few numbers (docs/spec-project-story.md §6):
  how long it ran, its phases, events, payments, files and vendors. With
  phases, each number counts theirs too.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { spanWords } from "#core/shared/projects/figures";
import { livePhases, openPhases, wholeCounts, wholeEvents, wholePayments, wholeSpan } from "#core/shared/projects/phases";
import { viewerDay } from "#core/shared/projects/steps";

const props = defineProps<{ project: ProjectRow }>();

const count = (c: number, one: string, many = `${one}s`) => `${c} ${c === 1 ? one : many}`;

const figures = computed(() => {
  const p = props.project;
  const events = wholeEvents(p);
  const phases = livePhases(p.children);
  const payments = wholePayments(p);
  const counts = wholeCounts(p);
  const span = wholeSpan(p);
  const meetings = events.filter((e) => e.type === "meeting").length;
  const done = events.filter((e) => e.status === "completed").length;
  const over = p.status === "completed";
  const length = spanWords(span.start, over ? span.end : viewerDay());
  const bare = (payments ?? []).filter((x) => x.hasPaper === false).length;
  return [
    length && { key: "length", icon: "lucide:calendar-range", label: over ? "Start to finish" : "So far", value: length, note: null },
    phases.length > 0 && { key: "phases", icon: "lucide:layers", label: "Phases", value: String(phases.length), note: `${phases.length - openPhases(phases).length} done` },
    { key: "events", icon: "lucide:list-checks", label: "Events", value: String(events.length), note: over || !events.length ? (meetings ? count(meetings, "meeting") : null) : `${done} done` },
    payments && { key: "payments", icon: "lucide:dollar-sign", label: "Payments", value: String(payments.length), note: bare ? `${bare} without an invoice` : null },
    { key: "files", icon: "lucide:file-text", label: "Files", value: String(counts.files), note: null },
    { key: "vendors", icon: "lucide:store", label: "Vendors", value: String(counts.vendors), note: null },
  ].filter((f): f is Exclude<typeof f, null | undefined | false | ""> => !!f);
});
</script>

<template>
  <dl class="ios-card grid grid-cols-2 gap-x-4 gap-y-5 p-4 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] lg:p-5" aria-label="This project in numbers" data-testid="project-figures">
    <div v-for="f in figures" :key="f.key" :data-figure="f.key">
      <dt class="flex items-center gap-1.5 text-sm t-text-muted"><Icon :name="f.icon" class="size-4 shrink-0" aria-hidden="true" />{{ f.label }}</dt>
      <dd class="mt-1">
        <span class="block text-2xl font-semibold t-text">{{ f.value }}</span>
        <span v-if="f.note" class="block text-xs t-text-muted">{{ f.note }}</span>
      </dd>
    </div>
  </dl>
</template>
