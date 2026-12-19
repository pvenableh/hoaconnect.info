<script setup lang="ts">
// Governing documents: a document's own details (title, kind, recording
// data, the document it amends). People who manage governing documents edit
// them here; the server
// checks again, never touches a provision, and writes the audit row with the
// fields before and after. A published document's details need a reason.
import { toast } from "vue-sonner";
import { kindLabel } from "#core/shared/governing/labels";
import { DOCUMENT_KINDS, type DocumentEdit } from "#core/shared/governing/review";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  document: { id: string; status: string } & Record<string, unknown>;
  orgId: string | null | undefined;
}>();
const emit = defineEmits<{ saved: [] }>();

const { editDocument, listDocuments } = useGoverningDocs(toRef(props, "orgId"));

// What this document may amend: the community's other documents. The server
// refuses itself and a circle again.
const NONE = "none";
const others = ref<{ id: string; label: string }[]>([]);
const loadOthers = async () => {
  if (import.meta.server || !props.orgId) return;
  try {
    const { documents } = await listDocuments();
    others.value = documents
      .filter((d) => d.id !== props.document.id)
      .map((d) => ({ id: d.id, label: `${d.title ?? "Untitled"}${d.recorded_on ? ` (${String(d.recorded_on).slice(0, 4)})` : ""}` }));
  } catch {
    others.value = [];
  }
};
watch(() => [props.orgId, props.document.id], loadOthers, { immediate: true });

const TEXT = ["title", "citation_prefix", "or_book", "clerk_file_no", "county"] as const;
const DATES = ["executed_on", "recorded_on"] as const;
const NUMBERS = ["or_page_start", "or_page_end"] as const;
type Field = "kind" | "amends" | (typeof TEXT)[number] | (typeof DATES)[number] | (typeof NUMBERS)[number];

// Everything is held as the text the boxes show; a date keeps its day only.
const stored = (field: Field, document: typeof props.document = props.document): string => {
  const value = document[field];
  if (field === "amends") return typeof value === "string" ? value : ((value as { id?: string } | null)?.id ?? NONE);
  if (value == null) return "";
  return (DATES as readonly string[]).includes(field) ? String(value).slice(0, 10) : String(value);
};
const FIELDS: Field[] = ["kind", "amends", ...TEXT, ...DATES, ...NUMBERS];
const blank = () => Object.fromEntries(FIELDS.map((f) => [f, stored(f)])) as Record<Field, string>;
const form = reactive(blank());
/** The answer to our own save: every box starts again from what was stored. */
let settled = false;
// The page reads the document again after any change on it (a provision saved,
// its status): boxes being edited here keep what was typed.
watch(
  () => props.document,
  (now, before) => {
    const all = settled || now.id !== before.id;
    settled = false;
    for (const f of FIELDS) if (all || String(form[f] ?? "").trim() === stored(f, before)) form[f] = stored(f);
  }
);

const published = computed(() => props.document.status !== "draft" && props.document.status !== "in_review");
const reason = ref("");
const changed = computed(() => FIELDS.filter((f) => String(form[f] ?? "").trim() !== stored(f)));
const saving = useSaving();

// Someone else editing these details, and the save-time check (plan §3.1, §3.2).
const { others: editors } = useEditingPresence("hoa_governing_documents", () => props.document.id, () => changed.value.length > 0, () => props.orgId);
const guard = useSaveGuard({
  reload: () => emit("saved"),
  mine: () => changed.value.map((f) => `${f}: ${String(form[f] ?? "").trim()}`).join("\n"),
});
watch(() => props.document.date_updated, (d) => (guard.stamp.value = (d as string | null | undefined) ?? null), { immediate: true });

const save = async () => {
  if (!changed.value.length) return;
  const edit: Record<string, unknown> = {};
  for (const field of changed.value) {
    const value = String(form[field] ?? "").trim();
    if ((NUMBERS as readonly string[]).includes(field)) edit[field] = value ? Number(value) : null;
    else if (field === "kind") edit[field] = value;
    else if (field === "amends") edit[field] = value === NONE ? null : value;
    else edit[field] = value || null;
  }
  await saving.run(async () => {
    try {
      const done = await guard.save((expect) => editDocument(props.document.id, edit as DocumentEdit, reason.value.trim() || undefined, expect));
      // "Review theirs" reloaded the page's copy; nothing was saved.
      if (!done) return;
      toast.success("Details saved");
      reason.value = "";
      settled = true;
      emit("saved");
    } catch (error: any) {
      toast.error(failureReason(error, "Could not save the details."));
    }
  });
};
</script>

<template>
  <details class="ios-card p-4" data-testid="governing-document-details">
    <summary class="type-body t-text cursor-pointer">Document details</summary>
    <form :ref="saving.root" class="mt-4 space-y-3" @submit.prevent="save">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="space-y-1 sm:col-span-2">
          <Label for="gov-doc-title">Title</Label>
          <AppInput id="gov-doc-title" v-model="form.title" />
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-kind">Kind of document</Label>
          <Select v-model="form.kind">
            <AppSelectTrigger id="gov-doc-kind"><SelectValue placeholder="Kind" /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="k in DOCUMENT_KINDS" :key="k" :value="k">{{ kindLabel(k) }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-prefix">Citation prefix</Label>
          <AppInput id="gov-doc-prefix" v-model="form.citation_prefix" placeholder="By-Law" />
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-executed">Signed on</Label>
          <DateInput id="gov-doc-executed" v-model="form.executed_on" />
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-recorded">Recorded on</Label>
          <DateInput id="gov-doc-recorded" v-model="form.recorded_on" />
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-book">Official Records book</Label>
          <AppInput id="gov-doc-book" v-model="form.or_book" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-1">
            <Label for="gov-doc-page-start">First page</Label>
            <AppInput id="gov-doc-page-start" v-model="form.or_page_start" type="number" min="1" inputmode="numeric" />
          </div>
          <div class="space-y-1">
            <Label for="gov-doc-page-end">Last page</Label>
            <AppInput id="gov-doc-page-end" v-model="form.or_page_end" type="number" min="1" inputmode="numeric" />
          </div>
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-clerk">Clerk's file number</Label>
          <AppInput id="gov-doc-clerk" v-model="form.clerk_file_no" />
        </div>
        <div class="space-y-1">
          <Label for="gov-doc-county">County</Label>
          <AppInput id="gov-doc-county" v-model="form.county" />
        </div>
        <div class="space-y-1 sm:col-span-2">
          <Label for="gov-doc-amends">Amends</Label>
          <Select v-model="form.amends">
            <AppSelectTrigger id="gov-doc-amends" data-testid="governing-document-amends"><SelectValue placeholder="Amends" /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="NONE">No other document</SelectItem>
              <SelectItem v-for="d in others" :key="d.id" :value="d.id">{{ d.label }}</SelectItem>
            </AppSelectContent>
          </Select>
          <p class="type-meta t-text-muted">The earlier document this one changes. Members see it on both documents' pages.</p>
        </div>
        <div v-if="published" class="space-y-1 sm:col-span-2">
          <Label for="gov-doc-reason">Reason for the change</Label>
          <AppInput id="gov-doc-reason" v-model="reason" placeholder="For example, the recorded date was mistyped" />
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <AppEditingPresence :others="editors" class="mr-auto" />
        <span v-if="published && changed.length && !reason.trim()" class="type-meta t-text-muted">Give a reason to save.</span>
        <AppButton type="submit" size="sm" :saving="saving.is()" :disabled="!changed.length || !String(form.title ?? '').trim() || (published && !reason.trim())">
          Save Details
        </AppButton>
      </div>
    </form>
  </details>
</template>
