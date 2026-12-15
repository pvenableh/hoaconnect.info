<!--
  ReportUploadSheet — post a reference report (docs/spec-finance-levels.md §4, §6).

  Multipart POST /api/org/financial-reports: one PDF (4 MB), its type and
  period (last month by default), who it is for (owners, or the board only),
  and where it came from. "Publish" posts it now; "Save draft" keeps it to the
  writers. A balance sheet is a point in time, so only its end date is asked.
  A native file input and selects, as the surrounding forms use.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { REPORT_TYPE_LABELS, defaultReportTitle, type ReportType } from "#core/shared/finance/reports";
import { STATEMENT_NAMES_NOTE } from "#core/shared/finance/month-totals";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; /** A period to start the form on (a gap to fill), as calendar days. */ prefill?: { start: string; end: string } | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ saved: [] }>();

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = Object.entries(REPORT_TYPE_LABELS) as Array<[ReportType, string]>;
const SOURCES = [
  { value: "board", label: "The board" },
  { value: "bookkeeper", label: "Your bookkeeper" },
  { value: "manager", label: "Your manager" },
  { value: "bank", label: "The bank" },
];

const pad = (n: number) => String(n).padStart(2, "0");
/** The month before today, as first and last day. */
function lastMonth(): { start: string; end: string } {
  const t = new Date();
  const y = t.getMonth() === 0 ? t.getFullYear() - 1 : t.getFullYear();
  const m = t.getMonth() === 0 ? 12 : t.getMonth();
  const end = new Date(y, m, 0).getDate();
  return { start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(end)}` };
}

const blank = () => {
  const p = lastMonth();
  return { type: "income_statement" as ReportType, start: p.start, end: p.end, title: "", audience: "owners", source: "board", notes: "" };
};
const form = ref(blank());
const file = ref<File | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const saving = useSaving();
const error = ref("");

watch(open, (isOpen) => {
  if (!isOpen) return;
  form.value = blank();
  if (props.prefill) form.value = { ...form.value, type: "bank_statement", start: props.prefill.start, end: props.prefill.end };
  file.value = null;
  error.value = "";
});

const pointInTime = computed(() => form.value.type === "balance_sheet");
const suggested = computed(() =>
  form.value.end ? defaultReportTitle(form.value.type, pointInTime.value ? null : form.value.start || null, form.value.end) : ""
);

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0] ?? null;
  input.value = "";
  error.value = "";
  if (!f) return;
  if (f.size > MAX_BYTES) {
    error.value = "That PDF is over 4 MB. Save a smaller copy and try again.";
    return;
  }
  file.value = f;
}

const canSave = computed(() => !!file.value && !!form.value.end);

async function save(publish: boolean) {
  const pdf = file.value;
  if (!canSave.value || !pdf) return;
  await saving.run(publish ? "publish" : "draft", async () => {
    error.value = "";
    const f = form.value;
    const body = new FormData();
    body.append("orgId", props.orgId);
    body.append("file", pdf, pdf.name);
    body.append("report_type", f.type);
    body.append("period_end", f.end);
    if (!pointInTime.value && f.start) body.append("period_start", f.start);
    if (f.title.trim()) body.append("title", f.title.trim());
    body.append("audience", f.audience);
    body.append("source", f.source);
    if (f.notes.trim()) body.append("notes", f.notes.trim());
    if (publish) body.append("publish", "true");
    try {
      await $fetch("/api/org/financial-reports", { method: "POST", body });
      toast.success(publish ? "Report published" : "Draft saved");
      open.value = false;
      emit("saved");
    } catch (e: any) {
      error.value = failureReason(e, "That didn't upload.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Post a report" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="report-upload-sheet" @submit.prevent="save(true)">
      <div class="space-y-1.5">
        <Label>PDF</Label>
        <input ref="picker" type="file" accept="application/pdf" class="hidden" data-testid="report-file" @change="onPicked" />
        <div class="flex items-center gap-3">
          <AppButton type="button" variant="outline" class="rounded-md" @click="picker?.click()">
            <Icon name="lucide:paperclip" class="w-4 h-4 mr-1.5" />
            {{ file ? "Choose another" : "Choose PDF" }}
          </AppButton>
          <span v-if="file" class="text-sm t-text-muted truncate">{{ file.name }}</span>
        </div>
      </div>

      <div class="space-y-1.5">
        <Label for="report-type">Type</Label>
        <select id="report-type" v-model="form.type" class="w-full px-3 py-2 border rounded-md bg-background">
          <option v-for="[value, label] in TYPES" :key="value" :value="value">{{ label }}</option>
        </select>
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <div v-if="!pointInTime" class="space-y-1.5">
          <Label for="report-start">Period starts</Label>
          <DateInput id="report-start" v-model="form.start" />
        </div>
        <div class="space-y-1.5">
          <Label for="report-end">{{ pointInTime ? "As of" : "Period ends" }}</Label>
          <DateInput id="report-end" v-model="form.end" />
        </div>
      </div>

      <div class="space-y-1.5">
        <Label for="report-title">Title (optional)</Label>
        <AppInput id="report-title" v-model="form.title" maxlength="160" :placeholder="suggested" />
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-1.5">
          <Label for="report-audience">Who can read it</Label>
          <select id="report-audience" v-model="form.audience" class="w-full px-3 py-2 border rounded-md bg-background">
            <option value="owners">Every member</option>
            <option value="board">Board only</option>
          </select>
          <p v-if="form.type === 'bank_statement' && form.audience === 'owners'" class="type-meta" data-testid="report-names-note">{{ STATEMENT_NAMES_NOTE }}</p>
        </div>
        <div class="space-y-1.5">
          <Label for="report-source">From</Label>
          <select id="report-source" v-model="form.source" class="w-full px-3 py-2 border rounded-md bg-background">
            <option v-for="s in SOURCES" :key="s.value" :value="s.value">{{ s.label }}</option>
          </select>
        </div>
      </div>

      <div class="space-y-1.5">
        <Label for="report-notes">Notes (optional)</Label>
        <AppTextarea id="report-notes" v-model="form.notes" rows="2" maxlength="5000" placeholder="For the board; owners do not see this" />
      </div>

      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="report-upload-error">{{ error }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="button" variant="outline" class="rounded-md" :saving="saving.is('draft')" :disabled="!canSave" data-testid="report-save-draft" @click="save(false)">
          Save Draft
        </AppButton>
        <AppButton type="submit" class="rounded-md" :saving="saving.is('publish')" saving-label="Publishing…" :disabled="!canSave" data-testid="report-publish">
          Publish
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
