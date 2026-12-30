<!--
  StatementWizard — Upload Statements (docs/plan-bank-pdf-wizard.md, "Wizard
  design"): every monthly PDF of every account in one drop, then Files, Check
  and fix, done. Its state is held here, not in the sheet, so closing and
  opening returns to the same place. A CSV, OFX, QFX or QBO goes to the upload
  sheet. Hosted by Past Years and Setup › Bank.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive } from "vue";
import WizardCheck from "./WizardCheck.vue";
import WizardFiles from "./WizardFiles.vue";
import { useStatementWizard, plural } from "./statement-wizard";
import type { PastAccountsAnswer } from "./past-books";

const props = defineProps<{ orgId: string; past: PastAccountsAnswer }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: []; "account-added": [] }>();

const wizard = reactive(useStatementWizard({ orgId: () => props.orgId, past: () => props.past, imported: () => emit("done") }));

const input = ref<HTMLInputElement | null>(null);
/** Unsaved typing on the fix screen: the only thing closing would lose. */
const dirty = ref(false);
/** The bank download the upload sheet has. */
const download = ref<number | null>(null);
const downloadFile = computed(() => wizard.downloads.find((d) => d.id === download.value)?.file ?? null);
const downloadOpen = ref(false);

async function add(files: File[]) {
  if (!files.length) return;
  const alone = await wizard.add(files);
  if (!alone) return;
  openDownload(wizard.downloads[0]!.id);
  open.value = false;
}
function chosen(event: Event) {
  const el = event.target as HTMLInputElement;
  void add(Array.from(el.files ?? []));
  el.value = "";
}
function openDownload(id: number) {
  download.value = id;
  downloadOpen.value = true;
}
function downloadDone() {
  if (download.value !== null) wizard.removeDownload(download.value);
  emit("done");
}
watch(downloadOpen, (isOpen) => {
  // A download that opened by itself is not left behind in the wizard.
  if (!isOpen && !open.value) wizard.downloads.splice(0);
});

/** A file dropped beside the drop area would open in the browser, and take the page with it. */
function strayDrop(event: DragEvent) {
  if (!open.value || event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}
onMounted(() => ["dragover", "drop"].forEach((n) => window.addEventListener(n, strayDrop as EventListener)));
onBeforeUnmount(() => ["dragover", "drop"].forEach((n) => window.removeEventListener(n, strayDrop as EventListener)));

watch(open, (isOpen) => {
  if (isOpen) return;
  // Reading stops after the file being read; what was read is kept.
  if (wizard.running === "reading") wizard.stop();
  wizard.openFix(null);
  dirty.value = false;
});

function finish() {
  wizard.clear();
  open.value = false;
}

const step = computed(() => (wizard.step === "files" ? "1 of 2 · Files" : "2 of 2 · Check and fix"));
/** Files already sent to be read (a reload, or what an import left), waiting only for Check and fix. */
const kept = computed(() => wizard.items.filter((i) => !i.leftOut && (i.status === "read" || i.status === "could_not_read")).length);
const readLabel = computed(() => {
  if (wizard.unread.length) return `Read ${plural(wizard.unread.length, "Statement")}`;
  return kept.value ? `Check ${plural(kept.value, "Statement")}` : "Read Statements";
});
const rows = computed(() => wizard.ready.reduce((n, i) => n + (i.preview?.toWrite ?? 0), 0));
const range = computed(() => {
  const days = wizard.ready.map((i) => i.span?.periodEnd).filter((d): d is string => !!d).sort();
  const month = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  if (!days.length) return "";
  const [from, to] = [month(days[0]!), month(days[days.length - 1]!)];
  return from === to ? from : `${from} to ${to}`;
});
</script>

<template>
  <div class="contents">
    <AppBottomSheet v-model:open="open" size="lg" title="Upload Statements" :description="step" :dirty="dirty">
      <AppDropTarget :accepts="['Files']" @files="add">
        <input ref="input" type="file" multiple accept=".pdf,.csv,.ofx,.qfx,.qbo,.txt,application/pdf" class="sr-only" tabindex="-1" aria-label="Statement files" data-testid="wizard-input" data-sheet-no-dirty @change="chosen">
        <WizardFiles v-if="wizard.step === 'files'" :org-id="orgId" :wizard="wizard" @choose="input?.click()" @open="openDownload" @account-added="emit('account-added')" />
        <WizardCheck v-else :org-id="orgId" :wizard="wizard" @choose="input?.click()" @open="openDownload" @account-added="emit('account-added')" @dirty="(d: boolean) => (dirty = d)" />
      </AppDropTarget>

      <template #footer>
        <div class="space-y-2">
          <p v-if="wizard.step === 'check' && !wizard.fixing && !wizard.running && wizard.ready.length" class="text-sm t-text-muted" data-testid="wizard-total">
            {{ plural(rows, "row") }}<template v-if="range">, {{ range }}</template>. Every one adds up.<template v-if="wizard.stayOut"> {{ wizard.stayOut }} {{ wizard.stayOut === 1 ? "stays" : "stay" }} out.</template>
          </p>
          <div class="flex flex-wrap justify-end gap-2">
            <AppButton v-if="wizard.fixing" type="button" variant="outline" data-testid="wizard-back" @click="wizard.openFix(null); dirty = false">Back to the List</AppButton>
            <template v-else-if="wizard.step === 'files'">
              <AppButton type="button" variant="outline" @click="open = false">{{ wizard.items.length ? "Close" : "Cancel" }}</AppButton>
              <AppButton type="button" :disabled="!wizard.unread.length && !kept" data-testid="wizard-read" @click="wizard.readAll()">
                {{ readLabel }}
              </AppButton>
            </template>
            <template v-else>
              <template v-if="wizard.done !== null && !wizard.running">
                <AppButton type="button" variant="outline" data-testid="wizard-add-more" @click="wizard.addMore()">Add More Files</AppButton>
              </template>
              <AppButton v-else type="button" variant="outline" @click="open = false">Close</AppButton>
              <template v-if="!wizard.running">
                <AppButton v-if="wizard.unread.length" type="button" :variant="wizard.ready.length ? 'outline' : undefined" data-testid="wizard-read-left" @click="wizard.readAll()">Read {{ plural(wizard.unread.length, "Statement") }}<AiSpendMark /></AppButton>
                <AppButton v-if="wizard.ready.length" type="button" data-testid="wizard-import" @click="wizard.importReady()">Import {{ plural(wizard.ready.length, "Statement") }}</AppButton>
              </template>
              <AppButton v-if="wizard.done !== null && !wizard.running" type="button" :variant="wizard.ready.length || wizard.unread.length ? 'outline' : undefined" data-testid="wizard-finish" @click="finish">Done</AppButton>
            </template>
          </div>
        </div>
      </template>
    </AppBottomSheet>

    <PastBooksUploadSheet v-model:open="downloadOpen" :org-id="orgId" :accounts="wizard.accounts" :file="downloadFile" @done="downloadDone" @account-added="emit('account-added')" />
  </div>
</template>
