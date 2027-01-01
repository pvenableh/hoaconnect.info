<!--
  VendorsRecordSheet — add or change a proposal, contract or other paper from a
  vendor (docs/spec-vendor-history.md). The file is optional: a price given on
  the phone is worth keeping too.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { QUESTION_FILE_ACCEPT, fileProblem } from "~/components/PastBooks/open-questions";
import { failureReason } from "#core/shared/failure-reason";
import {
  AMOUNT_PER, AMOUNT_PER_LABELS, RECORD_KINDS, RECORD_KIND_LABELS, RECORD_OUTCOMES, RECORD_OUTCOME_LABELS, hasOutcome,
  type VendorRecord,
} from "#core/shared/vendors/history";
import { RENEWALS, RENEWAL_LABELS, checkTerms } from "#core/shared/vendors/contract-alerts";

const props = defineProps<{ open: boolean; orgId: string; vendorId: string; record: VendorRecord | null; projects: ReadonlyArray<{ id: string; title: string }>; people: ReadonlyArray<{ id: string; name: string }>; alerts: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });
const { confirm } = useConfirm();
const saving = useSaving();
const selectClass = "flex h-11 w-full rounded-md border bg-transparent px-3 text-sm sm:h-9";

const blank = () => {
  const r = props.record;
  return {
    kind: r?.kind ?? ("proposal" as VendorRecord["kind"]), title: r?.title ?? "", outcome: r?.outcome ?? ("open" as VendorRecord["outcome"]),
    amount: r?.amount == null ? "" : String(r.amount), amountPer: r?.amountPer ?? ("once" as VendorRecord["amountPer"]),
    datedOn: r?.datedOn ?? "", startsOn: r?.startsOn ?? "", endsOn: r?.endsOn ?? "", summary: r?.summary ?? "", projectId: r?.project?.id ?? "",
    renewal: r?.renewal ?? ("unknown" as VendorRecord["renewal"]), renewsMonths: String(r?.renewsMonths ?? ""), noticeByDays: String(r?.noticeByDays ?? ""), noticeFromDays: String(r?.noticeFromDays ?? ""), alsoTell: r?.alsoTell ?? "",
  };
};
const form = ref(blank());
const file = shallowRef<File | null>(null);
watch(
  () => props.open,
  (o) => {
    if (!o) return;
    form.value = blank();
    file.value = null;
    tried.value = false;
  },
);
const problem = computed(() => (file.value ? fileProblem(file.value) : ""));
const isContract = computed(() => props.alerts && form.value.kind === "contract");
const countOf = (v: unknown) => (String(v ?? "").trim() ? Number(v) : null);
const termsProblem = computed(() => {
  const f = form.value;
  return isContract.value ? checkTerms({ endsOn: f.endsOn || null, renewal: f.renewal, renewsMonths: countOf(f.renewsMonths), noticeByDays: countOf(f.noticeByDays), noticeFromDays: countOf(f.noticeFromDays) }) : null;
});
/** Said only once a save was tried: a half-filled form is not a mistake yet. */
const tried = ref(false);
/** Someone named before who has since left stays listed, so saving does not change it unseen. */
const tellable = computed(() => (form.value.alsoTell && !props.people.some((p) => p.id === form.value.alsoTell) ? [{ id: form.value.alsoTell, name: "Someone no longer a member" }, ...props.people] : props.people));
const agreement = computed(() => hasOutcome(form.value.kind));
const base = computed(() => `/api/org/vendors/${encodeURIComponent(props.vendorId)}/records`);

async function save() {
  tried.value = true;
  if (problem.value || termsProblem.value) return;
  await saving.run(async () => {
    const body = new FormData();
    body.append("orgId", props.orgId);
    if (props.record) body.append("recordId", props.record.id);
    for (const [k, v] of Object.entries(form.value)) body.append(k, String(v ?? ""));
    if (file.value) body.append("file", file.value);
    try {
      await $fetch(base.value, { method: "POST", body });
      toast.success(props.record ? "Saved" : "Document added");
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save. Try again."));
    }
  });
}
async function remove() {
  const r = props.record;
  if (!r || !(await confirm({ title: `Delete ${r.title}?`, body: "The document and its details are deleted. Payments stay as they are. This cannot be undone.", confirmLabel: "Delete", destructive: true }))) return;
  await saving.run("remove", async () => {
    try {
      await $fetch(`${base.value}/${encodeURIComponent(r.id)}`, { method: "DELETE", query: { orgId: props.orgId } });
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't delete it. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="record ? 'Change Document' : 'Add Document'" description="A proposal, a contract, or anything else this vendor gave the board." size="md">
    <form id="vendor-record-form" :ref="saving.root" class="ui-kit grid gap-4 py-4" @submit.prevent="save">
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="grid gap-1.5">
          <Label for="vr-kind">What it is</Label>
          <select id="vr-kind" v-model="form.kind" :class="selectClass" data-testid="record-kind">
            <option v-for="k in RECORD_KINDS" :key="k" :value="k">{{ RECORD_KIND_LABELS[k] }}</option>
          </select>
        </div>
        <div v-if="agreement" class="grid gap-1.5">
          <Label for="vr-outcome">What the board decided</Label>
          <select id="vr-outcome" v-model="form.outcome" :class="selectClass" data-testid="record-outcome">
            <option v-for="o in RECORD_OUTCOMES" :key="o" :value="o">{{ RECORD_OUTCOME_LABELS[o] }}</option>
          </select>
        </div>
      </div>
      <div class="grid gap-1.5"><Label for="vr-title">What it is for</Label><AppInput id="vr-title" v-model="form.title" maxlength="160" required placeholder="Elevator maintenance" data-testid="record-title" /></div>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="grid gap-1.5"><Label for="vr-amount">Price</Label><AppInput id="vr-amount" v-model="form.amount" inputmode="decimal" placeholder="$0.00" /></div>
        <div class="grid gap-1.5">
          <Label for="vr-per">How often</Label>
          <select id="vr-per" v-model="form.amountPer" :class="selectClass">
            <option v-for="p in AMOUNT_PER" :key="p" :value="p">{{ AMOUNT_PER_LABELS[p] }}</option>
          </select>
        </div>
      </div>
      <div class="grid gap-4 sm:grid-cols-3">
        <div class="grid gap-1.5"><Label>Date on it</Label><DateInput v-model="form.datedOn" /></div>
        <div class="grid gap-1.5"><Label>Starts</Label><DateInput v-model="form.startsOn" /></div>
        <div class="grid gap-1.5"><Label>Ends</Label><DateInput v-model="form.endsOn" /></div>
      </div>
      <template v-if="isContract">
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="grid gap-1.5">
            <Label for="vr-renewal">When it ends</Label>
            <select id="vr-renewal" v-model="form.renewal" :class="selectClass" data-testid="record-renewal">
              <option v-for="r in RENEWALS" :key="r" :value="r">{{ RENEWAL_LABELS[r] }}</option>
            </select>
          </div>
          <div v-if="form.renewal === 'renews'" class="grid gap-1.5"><Label for="vr-months">Renews for (months)</Label><AppInput id="vr-months" v-model="form.renewsMonths" inputmode="numeric" placeholder="12" data-testid="record-months" /></div>
        </div>
        <fieldset v-if="form.renewal === 'renews'" class="grid gap-2">
          <legend class="text-sm font-medium">When notice can be given to stop it</legend>
          <p class="type-meta">For “90 to 120 days before it ends”, enter 120 and 90. Leave the first one empty if notice can be given at any time.</p>
          <div class="grid gap-4 sm:grid-cols-2">
            <div class="grid gap-1.5"><Label for="vr-from">First day, in days before it ends</Label><AppInput id="vr-from" v-model="form.noticeFromDays" inputmode="numeric" placeholder="120" data-testid="record-notice-from" /></div>
            <div class="grid gap-1.5"><Label for="vr-by">Last day, in days before it ends</Label><AppInput id="vr-by" v-model="form.noticeByDays" inputmode="numeric" placeholder="90" data-testid="record-notice-by" /></div>
          </div>
        </fieldset>
        <p v-if="tried && termsProblem" class="text-sm text-destructive" role="alert" data-testid="record-terms-problem">{{ termsProblem }}</p>
        <div class="grid gap-1.5">
          <Label for="vr-tell">Also tell</Label>
          <select id="vr-tell" v-model="form.alsoTell" :class="selectClass" data-testid="record-tell">
            <option value="">No one else</option>
            <option v-for="p in tellable" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <p class="type-meta">Admins, the board, property managers and people on its project are told before it renews or ends. Someone who can't open this page is told only the vendor's name.</p>
        </div>
      </template>
      <div v-if="projects.length" class="grid gap-1.5">
        <Label for="vr-project">For a project</Label>
        <select id="vr-project" v-model="form.projectId" :class="selectClass">
          <option value="">No project</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.title }}</option>
        </select>
      </div>
      <div class="grid gap-1.5"><Label for="vr-summary">What to remember</Label><AppTextarea id="vr-summary" v-model="form.summary" rows="3" maxlength="4000" placeholder="What was included, how to cancel, why the board said no" /></div>
      <div class="grid gap-1.5">
        <Label for="vr-file">{{ record?.file ? `Replace ${record.file.name}` : "File (PDF or photo)" }}</Label>
        <input id="vr-file" type="file" :accept="QUESTION_FILE_ACCEPT" class="text-sm min-h-[44px] max-w-full py-2.5" data-testid="record-file" @change="file = ($event.target as HTMLInputElement).files?.[0] ?? null">
        <p v-if="problem" class="text-sm text-destructive" role="alert">{{ problem }}</p>
      </div>
      <AppButton v-if="record" type="button" variant="ghost" class="text-destructive justify-self-start" :saving="saving.is('remove')" saving-label="Deleting…" data-testid="record-remove" @click="remove">Delete Document</AppButton>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="vendor-record-form" :saving="saving.is()" :disabled="!!problem" data-testid="record-save">{{ record ? "Save" : "Add Document" }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
