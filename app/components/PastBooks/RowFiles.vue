<!--
  RowFiles — the files on one past payment (docs/spec-transaction-files.md §6):
  each with what it is, whether owners can see it, and a press to open it; then
  a form to attach one. The form shows the chosen file before it is sent, and
  the switch starts where `ownersSeeDefault` puts it. Showing owners a file
  that is hidden asks first.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf, fdate, money } from "~/components/Bank/bank";
import { FILE_KINDS, FILE_KIND_LABELS, fileKindLabel, ownersSeeDefault, type FileKind, type TransactionFile } from "#core/shared/bank/transaction-files";
import { fileProblem, QUESTION_FILE_ACCEPT } from "./open-questions";
import type { PastRow } from "./past-years";
import type { TransactionFilesStore } from "./use-transaction-files";

const props = defineProps<{
  orgId: string;
  row: PastRow;
  store: TransactionFilesStore;
  /** The row's month is shared with owners: a file switched on shows at once. */
  shared?: boolean;
}>();

const { confirm } = useConfirm();
const saving = useSaving();
const error = ref("");
const id = useId();
const files = computed(() => props.store.ofRow(props.row.id));
const href = (f: TransactionFile) => `/api/org/past-books/files/${encodeURIComponent(f.id)}/file?orgId=${encodeURIComponent(props.orgId)}`;
const url = (f?: TransactionFile, tail = "") => `/api/org/past-books/files${f ? `/${encodeURIComponent(f.id)}` : ""}${tail}`;
const selectClass = "min-h-11 sm:min-h-0 px-3 py-2 border rounded-md bg-background text-sm";

async function write(key: string, run: () => Promise<{ file: TransactionFile | null }>): Promise<TransactionFile | null | undefined> {
  let out: TransactionFile | null | undefined;
  const from = props.orgId;
  await saving.run(key, async () => {
    error.value = "";
    try {
      out = (await run()).file;
      if (out) props.store.put(out, from);
    } catch (e) {
      error.value = errorOf(e);
    }
  });
  return out;
}

// ── A file already here ─────────────────────────────────────────────────────

const others = (f: TransactionFile) => f.rowIds.length - 1;
async function setOwners(f: TransactionFile, on: boolean) {
  if (on) {
    const check = f.kind === "check" ? "A check shows account and routing numbers. " : "";
    const ok = await confirm({
      title: "Let owners see this file?",
      body: `${check}Open it first and check that nothing in it is private. ${props.shared ? "Owners can open it right away while they can see Finances." : "Owners can open it once this month is shared with them."}`,
      confirmLabel: "Let Owners See It",
    });
    if (!ok) return;
  }
  await write(`see:${f.id}`, () => $fetch(url(f), { method: "PATCH", body: { orgId: props.orgId, ownersSee: on } }));
}
const setKind = (f: TransactionFile, to: string) => write(`kind:${f.id}`, () => $fetch(url(f), { method: "PATCH", body: { orgId: props.orgId, kind: to } }));
async function remove(f: TransactionFile) {
  const last = others(f) < 1;
  const ok = await confirm({
    title: last ? "Delete this file?" : "Take this file off this payment?",
    body: last ? "It is on no other payment. This cannot be undone." : `It stays on ${others(f)} other ${others(f) === 1 ? "payment" : "payments"}.`,
    confirmLabel: last ? "Delete File" : "Take Off",
    destructive: true,
  });
  if (!ok) return;
  const from = props.orgId;
  if ((await write(`remove:${f.id}`, () => $fetch(url(f, "/remove"), { method: "POST", body: { orgId: props.orgId, rowId: props.row.id } }))) === null) props.store.drop(f.id, from);
}

// ── Attaching ───────────────────────────────────────────────────────────────

const input = ref<HTMLInputElement | null>(null);
const chosen = shallowRef<File | null>(null);
const preview = ref("");
const kind = ref<FileKind>("invoice");
/** Null until they press the switch: it follows the default. */
const choice = ref<boolean | null>(null);
const problem = computed(() => (chosen.value ? fileProblem(chosen.value) : ""));
const start = computed(() => ownersSeeDefault(kind.value, [props.row], props.store.memberNames));
const ownersSee = computed(() => choice.value ?? start.value.on);
watch(kind, () => (choice.value = null));

function clearPreview() {
  if (preview.value) URL.revokeObjectURL(preview.value);
  preview.value = "";
}
function choose(file: File | null) {
  clearPreview();
  chosen.value = file;
  choice.value = null;
  error.value = "";
  if (file && !fileProblem(file)) preview.value = URL.createObjectURL(file);
  if (!file && input.value) input.value.value = "";
}
onBeforeUnmount(clearPreview);

async function attach() {
  const file = chosen.value;
  if (!file || problem.value) return;
  const body = new FormData();
  body.append("orgId", props.orgId);
  body.append("kind", kind.value);
  body.append("rowIds", JSON.stringify([props.row.id]));
  body.append("ownersSee", ownersSee.value ? "1" : "0");
  body.append("file", file);
  if (await write("attach", () => $fetch(url(), { method: "POST", body }))) {
    choose(null);
    toast.success("File attached");
  }
}

/** Files on other payments, newest first: one invoice can be paid in parts. */
const elsewhere = computed(() => props.store.files.filter((f) => !f.rowIds.includes(props.row.id)).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")));
const reuse = ref("");
async function attachExisting() {
  const f = elsewhere.value.find((x) => x.id === reuse.value);
  if (f && (await write("reuse", () => $fetch(url(f, "/rows"), { method: "POST", body: { orgId: props.orgId, rowId: props.row.id } })))) {
    reuse.value = "";
    toast.success("File attached");
  }
}
</script>

<template>
  <section class="space-y-3" :aria-label="`Files on ${fdate(row.date)}, ${row.name}, ${money(Math.abs(row.amount))}`" data-testid="row-files">
    <p class="type-micro t-text-muted">Files</p>
    <ul v-if="files.length" class="divide-y">
      <li v-for="f in files" :key="f.id" class="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm" data-testid="row-file">
        <a :href="href(f)" target="_blank" rel="noopener" class="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-3 sm:min-h-0">
          <img v-if="f.image" :src="href(f)" alt="" loading="lazy" class="size-12 shrink-0 rounded border object-cover">
          <Icon v-else name="lucide:file-text" class="size-5 shrink-0 t-text-muted" aria-hidden="true" />
          <span class="min-w-0">
            <span class="block truncate underline">{{ f.name }}</span>
            <span class="block text-xs t-text-muted">{{ fileKindLabel(f.kind) }}<template v-if="others(f)"> · also on {{ others(f) }} other {{ others(f) === 1 ? "payment" : "payments" }}</template><template v-if="f.by"> · {{ f.by }}</template></span>
          </span>
        </a>
        <template v-if="store.canAttach">
          <select :value="f.kind" :class="selectClass" :aria-label="`What ${f.name} is`" :disabled="saving.is(`kind:${f.id}`)" data-testid="row-file-kind" @change="setKind(f, ($event.target as HTMLSelectElement).value)">
            <option v-for="k in FILE_KINDS" :key="k" :value="k">{{ FILE_KIND_LABELS[k] }}</option>
          </select>
          <span class="flex min-h-11 items-center gap-2 sm:min-h-0">
            <AppSwitch :id="`see-${id}-${f.id}`" :model-value="f.ownersSee" :disabled="saving.is(`see:${f.id}`)" data-testid="row-file-owners" @update:model-value="(on: boolean) => setOwners(f, on)" />
            <Label :for="`see-${id}-${f.id}`">Owners can see this</Label>
          </span>
          <AppButton type="button" size="sm" variant="ghost" class="min-h-11 sm:min-h-0" :saving="saving.is(`remove:${f.id}`)" :aria-label="`Remove ${f.name}`" data-testid="row-file-remove" @click="remove(f)">Remove</AppButton>
        </template>
        <span v-else class="text-xs t-text-muted">{{ f.ownersSee ? "Owners can see this" : "Board only" }}</span>
      </li>
    </ul>
    <!-- allow-bare-empty: a line above the attach form under one row, not a page collection -->
    <p v-else class="text-sm t-text-muted">No files yet.</p>

    <form v-if="store.canAttach" class="space-y-3" @submit.prevent="attach">
      <div class="space-y-1">
        <Label :for="`file-${id}`" class="block">Attach an invoice, a receipt or a photo of a check</Label>
        <input :id="`file-${id}`" ref="input" type="file" :accept="QUESTION_FILE_ACCEPT" class="text-sm min-h-[44px] max-w-full py-2.5" data-testid="row-file-input" @change="choose(($event.target as HTMLInputElement).files?.[0] ?? null)">
      </div>
      <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>
      <template v-else-if="chosen">
        <img v-if="chosen.type.startsWith('image/')" :src="preview" alt="The file you chose" class="max-h-64 rounded border">
        <a v-else :href="preview" target="_blank" rel="noopener" class="text-sm underline">Look at {{ chosen.name }}</a>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div class="flex items-center gap-2">
            <Label :for="`kind-${id}`">This is</Label>
            <select :id="`kind-${id}`" v-model="kind" :class="selectClass" data-testid="row-file-new-kind">
              <option v-for="k in FILE_KINDS" :key="k" :value="k">{{ FILE_KIND_LABELS[k] }}</option>
            </select>
          </div>
          <span class="flex min-h-11 items-center gap-2 sm:min-h-0">
            <AppSwitch :id="`new-see-${id}`" :model-value="ownersSee" data-testid="row-file-new-owners" @update:model-value="(on: boolean) => (choice = on)" />
            <Label :for="`new-see-${id}`">Owners can see this</Label>
          </span>
        </div>
        <p class="text-xs t-text-muted" data-testid="row-file-why">
          <template v-if="ownersSee">{{ start.why ? `${start.why} ` : "" }}{{ shared ? "Owners can open it as soon as it is attached, while they can see Finances." : "Owners can open it once this month is shared with them." }}</template>
          <template v-else>Board only.{{ start.why ? ` ${start.why}` : "" }}</template>
        </p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="ghost" size="sm" class="min-h-11 sm:min-h-0" @click="choose(null)">Cancel</AppButton>
          <AppButton type="submit" size="sm" class="min-h-11 sm:min-h-0" :saving="saving.is('attach')" data-testid="row-file-attach">Attach File</AppButton>
        </div>
      </template>
      <div v-else-if="elsewhere.length" class="flex flex-wrap items-center gap-2">
        <Label :for="`reuse-${id}`" class="text-sm">Or use one already here</Label>
        <select :id="`reuse-${id}`" v-model="reuse" :class="[selectClass, 'max-w-full']" data-testid="row-file-reuse">
          <option value="">Choose a file</option>
          <option v-for="f in elsewhere" :key="f.id" :value="f.id">{{ f.name }}{{ f.rowTexts[0] ? ` (${f.rowTexts[0]})` : "" }}</option>
        </select>
        <AppButton v-if="reuse" type="button" size="sm" variant="outline" class="min-h-11 sm:min-h-0" :saving="saving.is('reuse')" data-testid="row-file-reuse-attach" @click="attachExisting">Attach</AppButton>
      </div>
    </form>
    <p v-if="error" class="text-sm text-destructive" role="alert">{{ error }}</p>
  </section>
</template>
