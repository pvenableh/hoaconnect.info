<!--
  MissingRecords — the gaps in a community's file record, beside the
  required-postings checklist (docs/plan-missing-statements.md). It only shows
  what the server found: months no published bank statement covers, drafts that
  would close them, and funds with no opening balance. Never enforced.
-->
<script setup lang="ts">
export interface RecordGap {
  from: string;
  to: string;
  months: number;
  start: string;
  end: string;
  label: string;
}
export interface RecordsFindings {
  gaps: RecordGap[];
  /** False when no bank statement is published: there is no start date, so no gaps can be found. */
  hasStatements: boolean;
  draftsWaiting: number;
  fundsMissingOpening: Array<{ id: string; name: string }>;
}

defineProps<{ records: RecordsFindings }>();
const emit = defineEmits<{ upload: [period: { start: string; end: string }] }>();
</script>

<template>
  <section class="ios-card p-4 sm:p-5 space-y-2" aria-labelledby="records-title" data-testid="missing-records">
    <h2 id="records-title" class="type-card t-text">Records on file</h2>
    <ul class="space-y-1.5">
      <li v-if="!records.hasStatements" class="flex items-start gap-2 text-sm" data-record="statements-none">
        <Icon name="lucide:circle-alert" class="w-4 h-4 mt-0.5 shrink-0 text-warning" aria-hidden="true" />
        <span class="t-text">Bank statements: none published yet</span>
      </li>
      <li v-else-if="!records.gaps.length" class="flex items-start gap-2 text-sm" data-record="statements-ok">
        <Icon name="lucide:circle-check" class="w-4 h-4 mt-0.5 shrink-0 text-success" aria-hidden="true" />
        <span class="t-text">Bank statements: every month is covered</span>
      </li>
      <li v-for="g in records.gaps" :key="g.from" class="flex items-start gap-2 text-sm" data-record="statement-gap">
        <Icon name="lucide:circle-alert" class="w-4 h-4 mt-0.5 shrink-0 text-warning" aria-hidden="true" />
        <span class="t-text">Bank statements missing: {{ g.label }}</span>
        <button type="button" class="ml-auto text-sm underline t-text-muted shrink-0" data-testid="upload-gap" @click="emit('upload', { start: g.start, end: g.end })">Upload statement</button>
      </li>
      <li v-if="records.draftsWaiting && (records.gaps.length || !records.hasStatements)" class="text-sm t-text-muted pl-6" data-record="drafts-waiting">
        {{ records.draftsWaiting }} {{ records.draftsWaiting === 1 ? "draft" : "drafts" }} waiting to publish
      </li>
      <li v-for="f in records.fundsMissingOpening" :key="f.id" class="flex items-start gap-2 text-sm" data-record="fund-opening">
        <Icon name="lucide:circle-alert" class="w-4 h-4 mt-0.5 shrink-0 text-warning" aria-hidden="true" />
        <span class="t-text">{{ f.name }}: no opening balance set</span>
      </li>
    </ul>
  </section>
</template>
