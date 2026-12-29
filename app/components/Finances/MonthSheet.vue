<!--
  MonthSheet — type one month's money in and out, its closing balance and its
  bank statement (docs/spec-finance-dashboard.md §6.4). Publish is the only
  save; a published month asks for a reason. What it may hold and when it is
  refused is core/shared/finance/month-totals.ts; the routes check it again.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { endedMonths, fieldKey, formOf, formTotal, MONTH_SECTIONS, monthName, readForm, STATEMENT_NAMES_NOTE, typingRefusal, type MonthTotalsAnswer } from "#core/shared/finance/month-totals";
import { failureReason } from "#core/shared/failure-reason";
import { money } from "./money";

const props = defineProps<{ orgId: string }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ saved: [] }>();

const MAX_BYTES = 4 * 1024 * 1024;
const { prompt } = useConfirm();
const { patchActiveHoa } = useActiveHoa();
const { getAuthUrl } = useDirectusFiles();
const saving = useSaving();
const data = ref<MonthTotalsAnswer | null>(null);
const month = ref("");
const fund = ref("");
const form = ref(formOf(null));
const file = ref<File | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const error = ref("");

const months = computed(() => [...new Set([...endedMonths(data.value?.today ?? "2000-01-01"), ...(data.value?.months ?? []).map((m) => m.month)])].sort().reverse());
const typed = computed(() => data.value?.months.find((m) => m.month === month.value) ?? null);
const facts = computed(() => data.value?.facts[month.value] ?? null);
const refusal = computed(() => (facts.value ? typingRefusal(monthName(month.value), facts.value) : null));
/** What the board is told before typing over what Finances shows now (spec-finance-year-parts §3.4). */
const notice = computed(() => {
  const f = facts.value;
  if (!f) return null;
  const name = monthName(month.value);
  if (f.typed) return f.recorded ? `${name} also has recorded money. Finances is showing the typed figures.` : null;
  if (f.beforeStart && f.statements) return `Past Years has bank statements for ${name}. Finances will show what you type here instead.`;
  return f.recorded ? `${name} has recorded money. Finances will show what you type here instead.` : null;
});

async function load() {
  error.value = "";
  data.value = null;
  try {
    const d = await $fetch<MonthTotalsAnswer>("/api/org/money/month-totals", { query: { orgId: props.orgId } });
    data.value = d;
    const free = (m: string) => !d.months.some((t) => t.month === m) && !typingRefusal("", d.facts[m]!);
    month.value = months.value.find(free) ?? months.value[0]!;
    start();
  } catch (e) {
    error.value = failureReason(e, "Couldn't load the months. Try again.");
  }
}
function start() {
  form.value = formOf(typed.value);
  file.value = null;
  error.value = "";
}
watch(open, (on) => on && load(), { immediate: true });

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = "";
  if (!f) return;
  error.value = f.size > MAX_BYTES ? "That PDF is over 4 MB. Save a smaller copy and try again." : "";
  if (!error.value) file.value = f;
}

function done(message: string, on: boolean) {
  toast.success(message);
  patchActiveHoa({ month_totals_on: on });
  open.value = false;
  emit("saved");
}

async function publish() {
  const read = readForm(form.value);
  error.value = "error" in read ? read.error : !file.value && !typed.value?.statement ? "Attach the month's bank statement as a PDF." : "";
  if ("error" in read || error.value) return;
  const name = monthName(month.value);
  const send = (reason?: string) => {
    const body = new FormData();
    for (const [k, v] of Object.entries({ orgId: props.orgId, lines: JSON.stringify(read.lines), closing_balance: String(read.closing), open: String(form.value.open), ...(reason ? { reason } : {}) })) body.append(k, v);
    if (file.value) body.append("file", file.value, file.value.name);
    return $fetch(`/api/org/money/month-totals/${month.value}`, { method: "PUT", body });
  };
  const was = typed.value && readForm(formOf(typed.value));
  // Only who may open the statement changed: no reason to ask for.
  if (was && (file.value || JSON.stringify(was) !== JSON.stringify(read))) {
    if ((await prompt({ title: `Why is ${name} changing?`, body: "The Community Ledger keeps the reason and the old figures, for the board.", required: true, maxLength: 300, confirmLabel: "Publish Changes", save: send })) !== null) done(`${name} changed`, true);
    return;
  }
  await saving.run("publish", async () => {
    try {
      await send();
      done(`${name} published`, true);
    } catch (e) {
      error.value = failureReason(e, "That month wasn't published. Try again.");
    }
  });
}

async function remove() {
  const name = monthName(month.value);
  const save = (reason: string) => $fetch(`/api/org/money/month-totals/${month.value}`, { method: "DELETE", body: { orgId: props.orgId, reason } });
  if ((await prompt({ title: `Remove ${name}?`, body: "Its figures leave Finances and its bank statement is withdrawn. Say why.", required: true, maxLength: 300, destructive: true, confirmLabel: "Remove", save })) !== null) done(`${name} removed`, data.value!.months.length > 1);
}

async function switchTo(source: "recorded" | "typed") {
  const at = month.value;
  const name = monthName(at);
  const body = source === "recorded" ? `Finances will show ${name}'s recorded money. Its typed figures are kept, not shown. Say why.` : `Finances will show ${name}'s typed figures in place of its recorded money. Say why.`;
  const save = (reason: string) => $fetch("/api/org/money/month-totals/source", { method: "POST", body: { orgId: props.orgId, month: at, source, reason } });
  if ((await prompt({ title: source === "recorded" ? "Use recorded money?" : "Use typed months?", body, required: true, maxLength: 300, confirmLabel: source === "recorded" ? "Use Recorded Money" : "Use Typed Months", save })) !== null) done(`${name} switched`, true);
}
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Monthly totals" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="month-sheet" @submit.prevent="publish">
      <div v-if="!data && !error" class="river-skeleton h-40 w-full" />
      <template v-if="data">
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-1.5">
            <Label for="month-pick">Month</Label>
            <select id="month-pick" v-model="month" :class="selectClass" data-sheet-no-dirty @change="start">
              <option v-for="m in months" :key="m" :value="m">{{ monthName(m) }}{{ data.months.some((t) => t.month === m) ? " · typed" : "" }}</option>
            </select>
          </div>
          <div v-if="data.funds.length > 1 && !refusal" class="space-y-1.5">
            <Label for="month-fund">Fund</Label>
            <select id="month-fund" v-model="fund" :class="selectClass" data-sheet-no-dirty>
              <option v-for="f in data.funds" :key="f.id ?? ''" :value="f.id ?? ''">{{ f.name }}</option>
            </select>
          </div>
        </div>

        <div v-if="refusal || notice" class="space-y-2" data-testid="month-source">
          <p class="text-sm t-text-muted">{{ refusal ?? notice }}</p>
          <AppButton v-if="facts?.typed && facts.recorded && !facts.beforeStart" type="button" variant="outline" size="sm" @click="switchTo('recorded')">Use Recorded Money</AppButton>
          <AppButton v-else-if="facts?.setAside && !facts.shared" type="button" variant="outline" size="sm" @click="switchTo('typed')">Use Typed Months</AppButton>
        </div>

        <template v-if="!refusal">
          <section v-for="s in MONTH_SECTIONS" :key="s.kind" :aria-label="s.title">
            <h3 class="type-card flex justify-between border-b pb-1"><span>{{ s.title }}</span><span class="tabular-nums" :data-total="s.kind">{{ money(formTotal(form, s.kind)) }}</span></h3>
            <div v-for="r in s.rows" :key="r.key" class="flex items-center gap-3 py-1.5">
              <label :for="`month-${s.kind}-${r.key}`" class="t-text text-sm flex-1 min-w-0">{{ r.label }}</label>
              <AppInput :id="`month-${s.kind}-${r.key}`" :model-value="form.amounts[fieldKey(s.kind, r.key, fund)] ?? ''" inputmode="decimal" placeholder="0" class="w-32 text-right tabular-nums" @update:model-value="form.amounts[fieldKey(s.kind, r.key, fund)] = String($event)" />
            </div>
          </section>

          <div class="flex items-center gap-3 border-t pt-3">
            <Label for="month-closing" class="flex-1">Closing balance on the bank statement</Label>
            <AppInput id="month-closing" v-model="form.closing" placeholder="0" class="w-32 text-right tabular-nums" />
          </div>
          <div class="flex items-center gap-3">
            <input ref="picker" type="file" accept="application/pdf" class="hidden" data-testid="month-file" @change="onPicked" />
            <AppButton type="button" variant="outline" @click="picker?.click()"><Icon name="lucide:paperclip" class="w-4 h-4 mr-1.5" />{{ file || typed?.statement ? "Replace Statement" : "Attach Statement" }}</AppButton>
            <span v-if="file" class="text-sm t-text-muted truncate">{{ file.name }}</span>
            <a v-else-if="typed?.statement" :href="getAuthUrl(typed.statement.fileId)" target="_blank" rel="noopener" class="text-sm underline truncate">{{ typed.statement.title }}</a>
            <span v-else class="text-sm t-text-muted">PDF, up to 4 MB</span>
          </div>
          <div class="flex items-start gap-3">
            <div class="flex-1">
              <Label for="month-open">Let every member open this statement</Label>
              <p class="type-meta t-text-muted">{{ STATEMENT_NAMES_NOTE }} While this is off, only the board can open it.</p>
            </div>
            <AppSwitch id="month-open" v-model="form.open" />
          </div>
        </template>
      </template>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton v-if="typed && !refusal" type="button" variant="ghost" class="mr-auto" data-testid="month-remove" @click="remove">Remove Month</AppButton>
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton v-if="data && !refusal" type="submit" :saving="saving.is('publish')" saving-label="Publishing…" data-testid="month-publish">Publish</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
