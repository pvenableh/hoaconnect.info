<!--
  ReportRow — one reference report in a list (docs/spec-finance-levels.md §6).
  Shared by the writers' workspace (status and audience badges, an actions
  slot) and the members' Financials page (title, period, who it is from, and
  the PDF through the asset proxy). Pure display; the page decides the actions.
-->
<script setup lang="ts">
import { REPORT_TYPE_LABELS, reportPeriodLabel, type ReportType } from "#core/shared/finance/reports";

export interface ReportItem {
  id: string;
  title: string;
  report_type: ReportType;
  period_start: string | null;
  period_end: string;
  file: string | null;
  source?: string | null;
  status?: string;
  audience?: string;
  notes?: string | null;
}

const props = defineProps<{ report: ReportItem; books?: boolean }>();

const FROM: Record<string, string> = {
  manager: "From your manager",
  bookkeeper: "From your bookkeeper",
  board: "From the board",
  bank: "From the bank",
};
const { getAuthUrl } = useDirectusFiles();
const url = computed(() => (props.report.file ? getAuthUrl(props.report.file) : null));
const STATUS: Record<string, string> = { draft: "Draft", published: "Published", withdrawn: "Withdrawn" };
</script>

<template>
  <li class="p-3 sm:p-4" :data-report="report.id">
    <div class="flex items-start gap-3">
      <Icon name="lucide:file-text" class="w-5 h-5 mt-0.5 shrink-0 t-text-muted" aria-hidden="true" />
      <div class="min-w-0 flex-1 space-y-0.5">
        <p class="font-medium t-text flex flex-wrap items-center gap-2">
          <span class="truncate">{{ report.title }}</span>
          <template v-if="books">
            <AppStatusDot :tone="report.status === 'published' ? 'good' : 'neutral'" :label="STATUS[report.status ?? ''] ?? report.status ?? ''" />
            <span v-if="report.audience === 'board'" class="type-meta t-text-muted">Board only</span>
          </template>
        </p>
        <p class="text-sm t-text-muted">
          {{ REPORT_TYPE_LABELS[report.report_type] ?? report.report_type }} · {{ reportPeriodLabel(report.period_start, report.period_end) }}<template v-if="report.source"> · {{ FROM[report.source] ?? report.source }}</template>
        </p>
        <p v-if="books && report.notes" class="text-xs t-text-muted">{{ report.notes }}</p>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <AppButton v-if="url" as="a" :href="url" target="_blank" rel="noopener" variant="outline" size="sm" :aria-label="`Open ${report.title}`" :data-open="report.id">
          <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" /> Open
        </AppButton>
        <slot name="actions" />
      </div>
    </div>
  </li>
</template>
