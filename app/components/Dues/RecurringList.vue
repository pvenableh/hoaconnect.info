<!--
  DuesRecurringList — the Money hub's Recurring tab (docs/spec-payments-desk.md
  §4.5). One row per dues group (the wizard's set of per-fund schedules): who,
  what a home owes each period, the funds, the next due date and its state. A
  row's ⋯ at the desk, and the sheet a row opens: Edit, Pause or
  Resume, End on a Date, Cancel. No money verb is on a swipe.

  Status, title and end date apply to the whole group
  (PATCH /api/org/money/schedules/[id]), with the save-time check: a verb on a
  group someone changed since the list loaded opens the conflict dialog.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { cadenceWords } from "#core/shared/billing/dues-form";
import { groupSchedules, type DuesGroup, type ScheduleListRow } from "#core/shared/billing/schedule-group";
import { usd } from "#core/shared/money/opening";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  orgId: string | null;
  schedules: ScheduleListRow[];
  /** money:bill: an admin or the Treasurer. */
  canBill: boolean;
  quickbooksLeads?: boolean;
  loading?: boolean;
}>();
const emit = defineEmits<{ setup: []; edit: [group: DuesGroup]; changed: [] }>();

const { confirm } = useConfirm();

const memberName = (m: unknown) => {
  const p = (m ?? {}) as { first_name?: string | null; last_name?: string | null };
  return [p.first_name, p.last_name].filter(Boolean).join(" ") || "One owner";
};
const groups = computed(() => groupSchedules(props.schedules, memberName));
const canAct = computed(() => props.canBill && !props.quickbooksLeads);

const amountWords = (g: DuesGroup) =>
  (g.amountCents == null
    ? "Each home's own amount"
    : g.method === "percent_interest"
      ? `${usd(g.amountCents)} shared ${cadenceWords(g.cadence).per}`
      : `${usd(g.amountCents)} ${cadenceWords(g.cadence).per}`) + (g.billMonthly ? ", billed monthly" : "");
const STATE = { active: "Active", paused: "Paused", canceled: "Cancelled", completed: "Ended" } as const;
const TONE = { active: "good", paused: "warn", canceled: "neutral", completed: "neutral" } as const;
const day = (d?: string | null) => (d ? formatCalendarDay(d) : "—");

const rows = computed(() =>
  groups.value.map((g) => ({
    id: g.id,
    group: g,
    title: g.title,
    who: g.who,
    funds: g.funds.join(" · "),
    amount: amountWords(g),
    next: g.nextDue ?? "",
    status: STATE[g.status],
  })),
);
const columns = computed(() => [
  { key: "title", label: "Title", sortable: true },
  { key: "who", label: "Who", sortable: true },
  { key: "funds", label: "Funds", hideOnMobile: true },
  { key: "next", label: "Next", sortable: true, hideOnMobile: true },
  { key: "amount", label: "Amount", align: "right" as const, class: "tabular-nums" },
  { key: "status", label: "Status" },
  ...(canAct.value ? [{ key: "actions", label: "Actions", align: "right" as const, hideOnMobile: true }] : []),
]);
const PHONE = { primary: "title", trailing: "amount", status: "status", meta: ["who", "funds"] };

// ── Verbs ──────────────────────────────────────────────────────────────────
const record = ref<DuesGroup | null>(null);
const recordOpen = ref(false);
const ending = ref<DuesGroup | null>(null);
const endOpen = ref(false);
const endDate = ref("");
// The verbs, and the End on a date sheet: one root each.
const saving = useSaving();
const savingEnd = useSaving();
// A reread after a change keeps the rows on screen.
const firstLoad = useFirstLoad(() => !!props.loading, () => props.orgId);

function open(row: Record<string, any>) {
  record.value = row.group as DuesGroup;
  recordOpen.value = true;
}

// The save-time check (docs/spec-presence.md §3): each verb sends the stamp of the
// group's first row as listed; "Review theirs" rereads the list and saves nothing.
const guard = useSaveGuard({ reload: () => emit("changed") });

async function patch(group: DuesGroup, body: Record<string, unknown>) {
  const first = group.rows[0]!;
  guard.stamp.value = first.date_updated ?? null;
  try {
    const done = await guard.save(async (expect) => {
      await $fetch(`/api/org/money/schedules/${first.id}`, { method: "PATCH", body: { orgId: props.orgId, ...body, ...(expect ? { expect } : {}) } });
      return {};
    });
    recordOpen.value = false;
    endOpen.value = false;
    if (done) emit("changed");
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to update the dues"));
  }
}
const setStatus = (group: DuesGroup, key: string, status: string) => saving.run(key, () => patch(group, { status }));
const saveEnd = () => {
  const group = ending.value;
  if (group && endDate.value) return savingEnd.run(() => patch(group, { end_date: endDate.value }));
};

function edit(group: DuesGroup) {
  recordOpen.value = false;
  emit("edit", group);
}

function askEnd(group: DuesGroup) {
  recordOpen.value = false;
  ending.value = group;
  endDate.value = String(group.rows[0]?.end_date ?? "").slice(0, 10);
  endOpen.value = true;
}

async function cancel(group: DuesGroup) {
  recordOpen.value = false;
  const ok = await confirm({
    title: `Cancel ${group.title}?`,
    body: "Bills already posted stay.",
    confirmLabel: "Cancel Dues",
    cancelLabel: "Keep",
    destructive: true,
  });
  if (ok) await setStatus(group, "cancel", "canceled");
}

const verbsOf = (g: DuesGroup) => [
  ...(g.status === "canceled" ? [] : [{ key: "edit", label: "Edit", icon: "lucide:pencil", run: () => edit(g) }]),
  ...(g.status === "active" ? [{ key: "pause", label: "Pause", icon: "lucide:pause", run: () => setStatus(g, "pause", "paused") }] : []),
  ...(g.status === "paused" ? [{ key: "resume", label: "Resume", icon: "lucide:play", run: () => setStatus(g, "resume", "active") }] : []),
  ...(g.status === "canceled"
    ? []
    : [
        { key: "end", label: "End on a Date", icon: "lucide:calendar-x", run: () => askEnd(g) },
        { key: "cancel", label: "Cancel Dues", icon: "lucide:x", run: () => cancel(g), danger: true },
      ]),
];
</script>

<template>
  <div class="space-y-3">
    <div v-if="canAct && rows.length" class="flex justify-end">
      <AppButton data-testid="set-up-dues" @click="emit('setup')">
        <Icon name="lucide:repeat" class="mr-1.5 h-4 w-4" />Set Up Dues
      </AppButton>
    </div>
    <!-- Lines funds-off has paused (plan-payments-easy Decided 13): why nothing posts. -->
    <template v-for="g in groups" :key="g.id">
      <p v-for="note in g.pausedNotes" :key="note" role="status" class="rounded-xl border p-3 text-sm t-text-muted" data-testid="dues-paused">
        <span class="font-medium t-text">{{ g.title }}:</span> {{ note }}
      </p>
    </template>
    <div class="ios-card overflow-hidden px-2 pb-2">
      <div v-if="!loading && !rows.length" class="py-2">
        <AppEmptyState
          icon="lucide:repeat"
          title="No recurring charges"
          description="Set up dues once and every home is billed on time."
        />
        <div v-if="canAct" class="flex justify-center pb-4">
          <AppButton data-testid="set-up-dues" @click="emit('setup')">Set Up Dues</AppButton>
        </div>
      </div>
      <AppDataTable v-else :columns="columns" :rows="rows" :phone="PHONE" :loading="firstLoad" @row-click="open">
        <template #cell-next="{ row }"><span class="t-text-muted">{{ day(row.next) }}</span></template>
        <template #cell-status="{ row }"><AppStatusDot :tone="TONE[row.group.status as keyof typeof TONE]" :label="row.status" /></template>
        <template #cell-actions="{ row }">
          <div class="flex justify-end" @click.stop @keydown.stop>
            <DropdownMenu v-if="verbsOf(row.group).length">
              <DropdownMenuTrigger as-child>
                <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                  <Icon name="lucide:more-horizontal" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem v-for="v in verbsOf(row.group)" :key="v.key" :disabled="saving.active.value" :class="'danger' in v ? 'text-destructive' : ''" @click="v.run()">
                  <Icon :name="v.icon" class="mr-2 h-4 w-4" />{{ v.label }}
                </DropdownMenuItem>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </div>
        </template>
      </AppDataTable>
    </div>

    <AppBottomSheet v-model:open="recordOpen" :title="record?.title ?? 'Dues'" :confirm-discard="false" close-button>
      <div v-if="record" :ref="saving.root" class="space-y-4" data-testid="dues-record">
        <p v-for="note in record.pausedNotes" :key="note" class="text-sm text-warning" data-testid="dues-record-paused">{{ note }}</p>
        <AppGroupedList as="dl">
          <AppGroupedField label="Who" :value="record.who" />
          <AppGroupedField label="Amount" :value="amountWords(record)" strong />
          <AppGroupedField label="Funds" :value="record.funds.join(' · ')" />
          <AppGroupedField label="Next due" :value="day(record.nextDue)" />
          <AppGroupedField label="Status" :value="STATE[record.status]" />
        </AppGroupedList>
        <div v-if="canAct" class="grid gap-2">
          <AppButton v-for="v in verbsOf(record)" :key="v.key" variant="outline" :saving="saving.is(v.key)" :class="'danger' in v ? 'text-destructive' : ''" :data-testid="`dues-${v.key}`" @click="v.run()">
            {{ v.label }}
          </AppButton>
        </div>
      </div>
    </AppBottomSheet>

    <AppBottomSheet v-model:open="endOpen" title="End on a date" size="sm">
      <form :ref="savingEnd.root" class="space-y-4" novalidate @submit.prevent="saveEnd">
        <p class="text-sm t-text-muted">No bills post for periods that start after this date.</p>
        <DateInput v-model="endDate" aria-label="End date" />
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" @click="endOpen = false">Cancel</AppButton>
          <AppButton type="submit" :saving="savingEnd.is()" :disabled="!endDate">Save</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </div>
</template>
