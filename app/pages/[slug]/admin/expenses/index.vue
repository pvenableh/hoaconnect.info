<script setup lang="ts">
import type { PaymentExpense } from "#core/types/directus";
import type { ProjectRow } from "#core/app/composables/useProjects";
import type { ExpenseRow } from "#core/app/composables/useExpenses";
import { isCountedExpense } from "#core/shared/expenses/expense-writes";
import { toast } from "vue-sonner";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import { PHOTO_UPLOAD_MAX_BYTES, PREPARING_PHOTO, fitPhoto, needsFit } from "#core/app/utils/photo-upload";
import { monthEnd } from "#core/shared/finance/month-totals";
import CoversMonths from "~/components/Finance/CoversMonths.vue";
import { failureReason } from "#core/shared/failure-reason";

// nav-gate: admins and every board seat (money:read). What anyone may DO to a
// row comes from the server (`row.actions`, docs/spec-money-approvals.md):
// every money:enter holder (admins, board seats, a manager with Projects)
// enters, submits, records paid and asks for voids. Approving is on the
// Approvals page, for the people the rule waits on. Nobody else sees a control.
definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const { listWithViewer, create, update, remove, submit, voidExpense, uploadReceipt, attachReceipt, receiptHref, EXPENSE_CATEGORIES, EXPENSE_STATUSES } = useExpenses();
const { list: listProjects } = useProjects();
const { confirm, prompt } = useConfirm();

// Projects available to tag an expense against (for the budget rollup).
const { data: projectOptions } = await useAsyncData(
  `expense-projects-${selectedOrgId.value}`,
  () => listProjects().catch(() => [] as ProjectRow[]),
  { watch: [selectedOrgId], server: false, default: () => [] as ProjectRow[] }
);
const projectName = (id: string | null | undefined) =>
  projectOptions.value?.find((p) => p.id === id)?.title || null;

const { data, status, refresh } = await useAsyncData(
  `admin-expenses-${selectedOrgId.value}`,
  () => listWithViewer(selectedOrgId.value || undefined),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
// Only the first read: the table stays up through a reread.
const pending = useFirstLoad(
  computed(() => status.value === "idle" || status.value === "pending"),
  () => selectedOrgId.value,
);
const expenses = computed<ExpenseRow[]>(() => data.value?.expenses ?? []);
const canEnter = computed(() => data.value?.canEnter === true);
const today = new Date().toLocaleDateString("en-CA");
/** The months a payment covers can be saved here. */
const coversReady = computed(() => data.value?.coversReady === true);

// --- Filters ------------------------------------------------------------
const categoryFilter = ref<string>("all");
const filtered = computed(() => {
  let rows = expenses.value;
  if (categoryFilter.value !== "all") rows = rows.filter((e) => e.category === categoryFilter.value);
  return rows;
});

// What went out or is committed: not drafts, rejections or voids.
const total = computed(() => filtered.value.filter(isCountedExpense).reduce((s, e) => s + (e.amount || 0), 0));

// --- Form (create / edit) ----------------------------------------------
const showForm = ref(false);
const formOpen = computed({
  get: () => showForm.value && canEnter.value,
  set: (v: boolean) => (showForm.value = v),
});
const editing = ref<ExpenseRow | null>(null);
const saving = useSaving();
const receiptFile = ref<File | null>(null);

const blank = () => ({
  title: "", vendor_ref: null as string | null, vendorLabel: "", legacyVendor: "", category: "other" as PaymentExpense["category"],
  amount: null as number | null, expense_date: "", description: "", notes: "",
  receipt: null as string | null, project: "" as string,
  /** "YYYY-MM", both or neither. */
  coversFrom: "", coversTo: "",
});
const form = ref(blank());
/** The vendor's usual category, when it is not the one on the form (offered, never forced). */
const usual = ref<string | null>(null);
const onVendor = (v: { label: string; default_category: string | null } | null) => {
  form.value.vendorLabel = v?.label ?? "";
  usual.value = null;
  if (!v?.default_category || v.default_category === form.value.category) return;
  // A category nobody has chosen yet is filled in; a chosen one is offered.
  if (form.value.category === "other") form.value.category = v.default_category as PaymentExpense["category"];
  else usual.value = v.default_category;
};

const openCreate = () => {
  if (!canEnter.value) return;
  editing.value = null;
  form.value = blank();
  usual.value = null;
  receiptFile.value = null;
  showForm.value = true;
};
// "+ New → Log Expense" and Spotlight land here with ?new=expense.
useCreateIntent("expense", openCreate);
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (v as { id?: string }).id ?? null : (v as string | null)) || null;
const openEdit = (e: ExpenseRow) => {
  editing.value = e;
  form.value = {
    title: e.title || "", vendor_ref: idOf(e.vendor_ref), vendorLabel: e.vendor || "",
    // Typed text from before the directory: shown, never saved again; the vendor field replaces it.
    legacyVendor: idOf(e.vendor_ref) ? "" : e.vendor || "", category: e.category || "other",
    amount: e.amount ?? null,
    expense_date: e.expense_date ? e.expense_date.slice(0, 10) : "",
    description: e.description || "", notes: e.notes || "",
    receipt: idOf(e.receipt), project: idOf(e.project) || "",
    coversFrom: e.covers_from?.slice(0, 7) ?? "", coversTo: e.covers_to?.slice(0, 7) ?? "",
  };
  receiptFile.value = null;
  showForm.value = true;
};

/** A paid expense keeps its amount, dates and fund; its category, vendor, notes and receipt change (a re-tag, with a Ledger line). */
const paidLocked = computed(() => editing.value?.status === "paid");
/** Once it is with the board, these reshape it and start a new round. */
const withBoard = computed(() => ["submitted", "approved", "rejected"].includes(String(editing.value?.status)));
const isDraft = computed(() => !editing.value || editing.value.status === "draft");

/** A receipt photo being redrawn to fit the 4 MB cap (fitPhoto). */
const preparingReceipt = ref(false);
const canSave = computed(() => !!form.value.title.trim() && (form.value.amount || 0) > 0 && !preparingReceipt.value);

/** The receipt already sent, so trying again after a refusal doesn't upload it twice. */
let sent: { file: File; id: string } | null = null;
const payload = async (row: ExpenseRow | null) => {
  // Read before the upload: it must be this form that is saved, whatever is open by then.
  const f = { ...form.value };
  const file = receiptFile.value;
  const locked = paidLocked.value;
  let receiptId = f.receipt;
  // A saved expense takes its receipt straight away; a new one names it on create.
  if (file) {
    if (sent?.file !== file) {
      sent = { file, id: row ? await attachReceipt(row.id, file, selectedOrgId.value || undefined) : await uploadReceipt(file) };
    }
    receiptId = sent.id;
  }
  const covers = coversReady.value ? { covers_from: f.coversFrom ? `${f.coversFrom}-01` : null, covers_to: f.coversTo ? monthEnd(f.coversTo) : null } : {};
  if (locked) return { ...covers, notes: f.notes || null, receipt: receiptId || null, category: f.category, vendor_ref: f.vendor_ref };
  return {
    ...covers,
    title: f.title.trim(),
    vendor_ref: f.vendor_ref,
    category: f.category,
    amount: f.amount ?? undefined,
    expense_date: f.expense_date || null,
    description: f.description || null,
    notes: f.notes || null,
    receipt: receiptId || null,
    project: f.project || null,
  };
};

/** Save Draft, Submit for Approval, or (once with the board) Save Changes. */
const save = async (andSubmit: boolean) => {
  if (!canSave.value || !selectedOrgId.value) return;
  const row = editing.value;
  await saving.run(andSubmit ? "submit" : "save", async () => {
    try {
      const body = await payload(row);
      if (!row) {
        await create(body, { submit: andSubmit, orgId: selectedOrgId.value });
        toast.success(andSubmit ? "Sent to the board for approval" : "Draft saved");
      } else {
        const was = row.status;
        const res = (await update(row.id, body, selectedOrgId.value)) as { status?: string } | null;
        if (andSubmit && res?.status !== "submitted") await submit(row.id, selectedOrgId.value);
        toast.success(
          andSubmit
            ? "Sent to the board for approval"
            : res?.status === "submitted" && was !== "draft"
              ? "Saved. It changed, so it goes back to the board."
              : "Expense updated"
        );
      }
      showForm.value = false;
      await refresh();
    } catch (e: any) {
      console.error("Failed to save expense:", e);
      toast.error(failureReason(e, "Failed to save expense"));
    }
  });
};

// --- Row actions (only the ones `row.actions` names) --------------------
const can = (row: ExpenseRow, action: string) => (row.actions as string[] | undefined)?.includes(action) === true;
const rowSaving = useSaving({ rows: true });

const run = async (row: ExpenseRow, fn: () => Promise<unknown>, done: string, button?: string) => {
  await rowSaving.run(row.id, async () => {
    try {
      await fn();
      toast.success(done);
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "That didn't work"));
    }
  }, { button });
};

const submitRow = (row: ExpenseRow) => run(row, () => submit(row.id, selectedOrgId.value || undefined), "Sent to the board for approval", "submit");

const deleteRow = async (row: ExpenseRow) => {
  const ok = await confirm({ title: `Delete the draft “${row.title}”?`, body: "Only drafts can be deleted.", destructive: true });
  if (ok) await run(row, () => remove(row.id, selectedOrgId.value || undefined), "Draft deleted");
};

const voidRow = async (row: ExpenseRow) => {
  const atOnce = can(row, "void");
  const reason = await prompt({
    title: atOnce ? `Void “${row.title}”?` : `Ask the board to void “${row.title}”?`,
    body: atOnce
      ? "It stays on record as void."
      : "Voiding an approved or paid expense needs the board's approval, like spending does. You can't approve your own request.",
    label: "Why",
    multiline: true,
    required: true,
    maxLength: 1000,
    confirmLabel: atOnce ? "Void" : "Ask to Void",
    destructive: true,
    save: (text) => voidExpense(row.id, text, selectedOrgId.value || undefined),
  });
  if (reason === null) return;
  await run(row, async () => {}, atOnce ? "Expense voided" : "Void sent to the board");
};

const paying = ref<ExpenseRow | null>(null);

// What /api/org/expenses/receipt takes (expense-receipts.ts). A phone photo
// over the cap, or a HEIC, is redrawn as a JPEG that fits first (fitPhoto).
const RECEIPT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const RECEIPT_MAX_BYTES = PHOTO_UPLOAD_MAX_BYTES;

const onFile = async (ev: Event) => {
  const input = ev.target as HTMLInputElement;
  let f = input.files?.[0] || null;
  if (f && needsFit(f, { maxBytes: RECEIPT_MAX_BYTES, types: RECEIPT_TYPES })) {
    preparingReceipt.value = true;
    try {
      f = (await fitPhoto(f, { maxBytes: RECEIPT_MAX_BYTES, types: RECEIPT_TYPES })).file;
    } finally {
      preparingReceipt.value = false;
    }
  }
  if (f && !RECEIPT_TYPES.includes(f.type)) {
    toast.error("A receipt has to be a PDF or a photo (JPEG, PNG or WebP).");
    input.value = "";
    receiptFile.value = null;
    return;
  }
  if (f && f.size > RECEIPT_MAX_BYTES) {
    toast.error("That file is over 4 MB. Save a smaller copy and try again.");
    input.value = "";
    receiptFile.value = null;
    return;
  }
  receiptFile.value = f;
};

// Through the server, by the expense (GET /api/org/expenses/[id]/receipt):
// it checks who reads the books, so every board seat and admin on this page
// opens it, and a receipt is never every member's.
const receiptUrl = (e: ExpenseRow) => (idOf(e.receipt) ? receiptHref(e.id, selectedOrgId.value || undefined) : null);

// --- Formatting ---------------------------------------------------------
const currency = (v?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
// An expense's date is a day picked in a date field, handed back as midnight
// UTC: shown as the day it was entered for, not the evening before west of UTC.
const fdate = (d?: string | null) => formatCalendarDay(calendarDayOf(d));

const CAT_LABEL: Record<string, string> = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));
const STATUS_LABEL: Record<string, string> = Object.fromEntries(EXPENSE_STATUSES.map((s) => [s.value, s.label]));
const STATUS_CLASS: Record<string, string> = {
  draft: "t-bg-subtle t-text-muted",
  submitted: "bg-info/15 text-info",
  approved: "bg-info/15 text-info",
  rejected: "bg-destructive/15 text-destructive",
  paid: "bg-success/15 text-success",
  void: "t-bg-subtle t-text-muted line-through",
};

/** The approval line under the status: progress while open, or why it stalls. */
const approvalLine = (row: ExpenseRow): string | null => {
  const a = row.approval_summary;
  if (!a) return null;
  if (a.state === "pending") return a.progress;
  if (a.state === "cannot_approve") return "Cannot be approved";
  if (a.state === "rejected" && row.status === "paid") return "Rejected after payment";
  if (a.state === "approved" && row.status === "paid" && row.paid_without_approval) return "Approved after payment";
  return null;
};

const asRow = (r: unknown) => r as ExpenseRow;

// The title and vendor wrap: kept on one line they took 445px, and from 768px
// up the table ran past its card with Amount cut at the edge.
const expenseColumns = [
  { key: "title", label: "Expense", sortable: true, class: "whitespace-normal min-w-48" },
  { key: "category", label: "Category", sortable: true },
  { key: "expense_date", label: "Date", sortable: true },
  { key: "amount", label: "Amount", align: "right" as const, sortable: true, class: "tabular-nums" },
  { key: "status", label: "Status", sortable: true },
  { key: "actions", label: "Actions", align: "right" as const },
];

// The phone contract (W5.3, W10.4): what it was and how much, then its status
// dot, date and category. Project, description, notes, who entered and paid
// it, the receipt and every action move into the record (a row opens it) and
// the row's ⋯. The desk keeps every column. Never a swipe: money rows don't.
const expensePhone = { primary: "title", trailing: "amount", status: "status", meta: ["expense_date", "category"] };
// The same width the table switches its rows at (below 640 px). Rows load on
// the client only (server: false), so the server never renders a row to mismatch.
const { isCompact: phone } = useWidthClass();

const STATUS_TONE: Record<string, "neutral" | "good" | "warn" | "bad" | "info"> = {
  draft: "neutral",
  submitted: "info",
  approved: "info",
  rejected: "bad",
  paid: "good",
  void: "neutral",
};

// --- The record (a phone row opens it) ----------------------------------
const record = ref<ExpenseRow | null>(null);
const openRecord = (r: unknown) => (record.value = asRow(r));

// A vendor's page links one expense here (?expense=<id>): its record opens once the list is in, and the param goes.
const route = useRoute();
const router = useRouter();
watch(
  [expenses, () => route.query.expense],
  async ([rows, id]) => {
    if (!id || !data.value) return;
    const row = rows.find((e) => e.id === id);
    if (row) record.value = row;
    else toast.error("That expense isn't in this list.");
    const { expense: _opened, ...rest } = route.query;
    await router.replace({ query: rest });
  },
  { immediate: true }
);

/** A verb from the record or a row's ⋯: the same handlers, and confirms, as the desk's buttons. */
const act = (verb: "submit" | "pay" | "edit" | "void" | "delete", row: ExpenseRow) => {
  if (verb === "submit") return submitRow(row);
  if (verb === "pay") return (paying.value = row);
  if (verb === "edit") return openEdit(row);
  if (verb === "void") return voidRow(row);
  if (verb === "delete") return deleteRow(row);
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Expenses"
        :primary="canEnter ? { label: 'New expense', icon: 'lucide:plus', onSelect: openCreate } : undefined">
        <template #actions><GuidePanel screen="expenses" /></template>
      </AppPageHeader>

      <div class="ios-card p-5">
        <p class="text-xs uppercase tracking-wide t-text-muted">{{ categoryFilter === 'all' ? 'Total' : CAT_LABEL[categoryFilter] }}</p>
        <!-- Unknown until the first read lands, not $0.00 (a later refresh keeps the figure). -->
        <div v-if="pending && !data" class="river-skeleton h-8 w-28 mt-1" />
        <p v-else class="text-2xl font-semibold tabular-nums t-text mt-1">{{ currency(total) }}</p>
        <p class="text-xs t-text-muted mt-1">Submitted, approved and paid. Drafts, rejections and voids are left out.</p>
      </div>

      <!-- Category filter: a Select, as plan §2.3 asks of any filter but the one status filter -->
      <div>
        <Select v-model="categoryFilter">
          <AppSelectTrigger class="w-44" aria-label="Category">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="opt in [{ value: 'all', label: 'All categories' }, ...EXPENSE_CATEGORIES]" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </SelectItem>
          </AppSelectContent>
        </Select>
      </div>

      <!-- Table -->
      <div class="ios-card overflow-hidden px-2 pb-2">
        <AppDataTable
          :columns="expenseColumns"
          :phone="expensePhone"
          :rows="filtered"
          :loading="pending"
          :filtered="categoryFilter !== 'all'"
          empty-title="No expenses yet"
          empty-description="Record what the association spends. The board approves it, and it shows up here and in Reports."
          empty-icon="lucide:receipt"
          v-on="phone ? { rowClick: openRecord } : {}"
        >
          <template #cell-title="{ row }">
            <span class="t-text">{{ row.title }}</span>
            <span v-if="row.vendor" class="t-text-muted text-xs ml-2">{{ row.vendor }}</span>
            <template v-if="!phone">
            <span
              v-if="projectName(idOf(row.project))"
              class="inline-flex items-center gap-1 t-bg-subtle rounded-md px-1.5 py-0.5 type-micro t-text-accent ml-2 align-middle"
            >
              <Icon name="lucide:rocket" class="w-2.5 h-2.5" />{{ projectName(idOf(row.project)) }}
            </span>
            <span v-if="row.paid_at_bank" class="inline-flex items-center gap-1 t-bg-subtle rounded-md px-1.5 py-0.5 type-micro t-text-muted ml-2 align-middle" data-testid="paid-at-bank">
              <Icon name="lucide:landmark" class="w-2.5 h-2.5" />Paid at the bank
            </span>
            <span v-if="row.paid_without_approval" class="inline-flex items-center gap-1 bg-warning/15 text-warning rounded-md px-2 py-0.5 text-xs font-medium ml-2 align-middle">
              <Icon name="lucide:alert-triangle" class="w-3 h-3" />Paid before approval
            </span>
            </template>
          </template>
          <template #cell-category="{ value }">
            <span class="t-text-muted">{{ CAT_LABEL[value as string] }}</span>
          </template>
          <template #cell-expense_date="{ value }">
            <span class="t-text-muted">{{ fdate(value as string) }}</span>
          </template>
          <template #cell-amount="{ value, row }">
            <span class="font-medium t-text">{{ currency(value as number) }}</span>
            <ExpensesRowMore
              v-if="phone"
              class="ml-1 align-middle"
              :row="asRow(row)"
              :receipt-url="receiptUrl(asRow(row))"
              :busy="rowSaving.is(row.id)"
              @act="(v) => act(v, asRow(row))"
            />
          </template>
          <template #cell-status="{ row }">
            <AppStatusDot
              v-if="phone"
              :tone="STATUS_TONE[row.status as string] ?? 'neutral'"
              :label="STATUS_LABEL[row.status as string] ?? String(row.status)"
            />
            <div v-else class="flex flex-col items-start gap-0.5">
              <span class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium" :class="STATUS_CLASS[row.status as string]">
                {{ STATUS_LABEL[row.status as string] ?? row.status }}
              </span>
              <span v-if="approvalLine(asRow(row))" class="text-xs t-text-muted">{{ approvalLine(asRow(row)) }}</span>
              <span v-if="asRow(row).void_pending" class="text-xs t-text-muted">Void awaiting approval</span>
            </div>
          </template>
          <template #cell-actions="{ row }">
            <div class="flex flex-wrap items-center justify-end gap-2">
              <AppButton v-if="can(asRow(row), 'submit')" size="sm" variant="outline" :saving="rowSaving.is(row.id, 'submit')" saving-label="Sending…" :disabled="rowSaving.is(row.id)" @click="submitRow(asRow(row))">Submit</AppButton>
              <AppButton v-if="can(asRow(row), 'pay')" size="sm" variant="outline" :disabled="rowSaving.is(row.id)" @click="paying = asRow(row)">Record paid</AppButton>
              <AppButton
                v-if="receiptUrl(asRow(row))"
                as="a"
                variant="outline"
                size="icon-sm"
                :href="receiptUrl(asRow(row))!"
                target="_blank"
                rel="noopener"
                aria-label="View receipt"
                title="View receipt"
              >
                <Icon name="lucide:paperclip" />
              </AppButton>
              <AppButton v-if="can(asRow(row), 'edit')" variant="outline" size="icon-sm" aria-label="Edit expense" title="Edit" @click="openEdit(asRow(row))">
                <Icon name="lucide:pencil" />
              </AppButton>
              <AppButton
                v-if="can(asRow(row), 'void') || can(asRow(row), 'ask_void')"
                variant="outline"
                size="icon-sm"
                :aria-label="can(asRow(row), 'void') ? 'Void expense' : 'Ask to void'"
                :title="can(asRow(row), 'void') ? 'Void' : 'Ask to void'"
                :disabled="rowSaving.is(row.id)"
                @click="voidRow(asRow(row))"
              >
                <Icon name="lucide:ban" />
              </AppButton>
              <AppButton v-if="can(asRow(row), 'delete')" variant="destructive" size="icon-sm" aria-label="Delete draft" title="Delete draft" :disabled="rowSaving.is(row.id)" @click="deleteRow(asRow(row))">
                <Icon name="lucide:trash-2" />
              </AppButton>
            </div>
          </template>
        </AppDataTable>
      </div>
    </PageContainer>

    <!-- New / edit: a sheet (a bottom sheet on a phone, a form sheet at the desk). -->
    <AppBottomSheet v-model:open="formOpen" :title="editing ? 'Edit expense' : 'New expense'" size="md">
      <form id="expense-form" :ref="saving.root" class="space-y-4 py-4" @submit.prevent="save(false)">
        <p v-if="withBoard" class="text-sm t-text-muted">
          Changing the amount, vendor or title sends it back to the board for a new round of approval, and you can't
          approve that round.
        </p>
        <p v-if="paidLocked" class="text-sm t-text-muted">
          A paid expense keeps its amount, dates and details. You can change its category, vendor, notes, receipt and
          the months it covers. A new category or vendor is written to the Community Ledger. To correct the rest, void it and enter it again.
        </p>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="space-y-1.5 md:col-span-2">
            <Label for="expense-title">Title</Label>
            <AppInput id="expense-title" v-model="form.title" :disabled="paidLocked" placeholder="e.g. Landscaping — October" />
          </div>
          <div class="space-y-1.5">
            <Label for="expense-vendor">Vendor</Label>
            <p v-if="form.legacyVendor && !form.vendor_ref" class="type-meta t-text-muted" data-testid="expense-vendor-typed">
              Typed before: “{{ form.legacyVendor }}”. Choose it from the directory.
            </p>
            <VendorsPicker
              v-if="selectedOrgId"
              v-model="form.vendor_ref"
              :org-id="selectedOrgId"
              :label="form.vendorLabel"
              :category="form.category"
              input-id="expense-vendor"
              @picked="onVendor"
            />
          </div>
          <div class="space-y-1.5">
            <Label for="expense-amount">Amount</Label>
            <div class="relative">
              <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
              <AppInput id="expense-amount" v-model.number="form.amount" :disabled="paidLocked" type="number" min="0" step="0.01" placeholder="0.00" class="pl-7" />
            </div>
          </div>
          <div class="space-y-1.5">
            <Label for="expense-category">Category</Label>
            <select id="expense-category" v-model="form.category" class="w-full px-3 py-2 border rounded-md bg-background">
              <option v-for="c in EXPENSE_CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
            </select>
            <p v-if="usual" class="type-meta t-text-muted" data-testid="expense-usual-category">
              {{ form.vendorLabel }} usually means {{ CAT_LABEL[usual] }}.
              <AppButton type="button" variant="link" size="sm" class="h-auto p-0" @click="form.category = usual as any; usual = null">Use it</AppButton>
            </p>
          </div>
          <div class="space-y-1.5">
            <Label for="expense-date">Expense date</Label>
            <DateInput id="expense-date" v-model="form.expense_date" :disabled="paidLocked" />
          </div>
          <CoversMonths
            v-if="coversReady"
            class="md:col-span-2"
            :from="form.coversFrom"
            :to="form.coversTo"
            :cents="Math.round((form.amount || 0) * 100)"
            :paid="(editing?.paid_date || form.expense_date || today).slice(0, 7)"
            @change="(from, to) => { form.coversFrom = from; form.coversTo = to; }"
          />
          <div v-if="projectOptions?.length" class="space-y-1.5 md:col-span-2">
            <Label for="expense-project">Project <span class="t-text-muted font-normal">(optional — rolls into the project's budget)</span></Label>
            <select id="expense-project" v-model="form.project" :disabled="paidLocked" class="w-full px-3 py-2 border rounded-md bg-background">
              <option value="">No project</option>
              <option v-for="p in projectOptions" :key="p.id" :value="p.id">{{ p.title }}</option>
            </select>
          </div>
          <div class="space-y-1.5 md:col-span-2">
            <Label for="expense-description">Description</Label>
            <AppInput id="expense-description" v-model="form.description" :disabled="paidLocked" placeholder="What is this for?" />
          </div>
          <div class="space-y-1.5 md:col-span-2">
            <Label for="expense-notes">Notes</Label>
            <AppInput id="expense-notes" v-model="form.notes" placeholder="Invoice number, anything the board should know" />
          </div>
          <div class="space-y-1.5 md:col-span-2">
            <Label for="expense-receipt">Receipt / invoice</Label>
            <!-- On a phone: the camera, straight to a photo of the receipt. The
                 same upload as the file below (POST /api/org/expenses/receipt,
                 or /[id]/receipt once saved): 4 MB at most, so a larger
                 photo is redrawn to fit first (fitPhoto). -->
            <AppButton as="label" type="button" variant="outline" class="md:hidden w-full min-h-[44px] cursor-pointer">
              <Icon name="lucide:camera" class="size-4" />
              Take a photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                class="sr-only"
                data-testid="expense-receipt-camera"
                @change="onFile"
              />
            </AppButton>
            <input
              id="expense-receipt"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              class="block w-full text-sm t-text-muted"
              data-testid="expense-receipt-file"
              @change="onFile"
            />
            <p v-if="preparingReceipt" class="text-xs t-text-muted" role="status" data-testid="expense-receipt-preparing">{{ PREPARING_PHOTO }}</p>
            <p v-else-if="receiptFile" class="text-xs t-text-muted" data-testid="expense-receipt-chosen">{{ receiptFile.name }}</p>
            <p v-else-if="form.receipt" class="text-xs t-text-muted">A receipt is already attached. Choosing a new file replaces it.</p>
          </div>
        </div>
      </form>
      <template #footer>
        <AppButton type="button" variant="outline" @click="formOpen = false">Cancel</AppButton>
        <template v-if="isDraft">
          <AppButton type="submit" form="expense-form" variant="outline" :saving="saving.is('save')" :disabled="!canSave">Save Draft</AppButton>
          <AppButton type="button" :saving="saving.is('submit')" saving-label="Sending…" :disabled="!canSave" data-testid="expense-submit" @click="save(true)">
            Submit for Approval
          </AppButton>
        </template>
        <AppButton v-else type="submit" form="expense-form" :saving="saving.is('save')" :disabled="!canSave">
          Save Changes
        </AppButton>
      </template>
    </AppBottomSheet>
    <ExpensesRecordSheet
      v-model:expense="record"
      :status-label="record ? (STATUS_LABEL[record.status as string] ?? String(record.status)) : undefined"
      :tone="record ? STATUS_TONE[record.status as string] : undefined"
      :category-label="record ? CAT_LABEL[record.category as string] : undefined"
      :project-name="record ? projectName(idOf(record.project)) : null"
      :approval="record ? approvalLine(record) : null"
      :receipt-url="record ? receiptUrl(record) : null"
      :busy="!!record && rowSaving.is(record.id)"
      @act="act"
    />
    <ExpensesPaySheet v-if="selectedOrgId" v-model:expense="paying" :org-id="selectedOrgId" @saved="refresh()" />
  </div>
</template>
