<!--
  ConnectionsConnectionAudit — the view log on Setup › Connections
  (docs/spec-connections.md, "Who sees what": the audit).

  Who opened what, when: newest first, 50 a page. Filters: the kind of view,
  a date range (UTC days, `to` inclusive), and a person (choose a name in the
  log to show only theirs). Export CSV downloads every row the filters match.
  Reading the audit is not itself logged.
-->
<script setup lang="ts">
import type { ConnectionAuditFilters, ConnectionAuditRow } from "#core/app/composables/useConnections";
import { CONNECTION_VIEW_KINDS, VIEW_KIND_LABELS, type ConnectionViewKind } from "#core/shared/connections/records";

const api = useConnections();
const ALL = "all";
const LIMIT = 50;

const kind = ref<string>(ALL);
const from = ref("");
const to = ref("");
const person = ref<{ id: string; name: string } | null>(null);
const page = ref(1);

// The date field reports each keystroke of the year ("0002-12-03" while 2026 is typed);
// a day before the log could hold anything is a year still being typed, so it is not sent.
const dayOf = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= "2000-01-01" ? v : null);

const filters = computed<ConnectionAuditFilters>(() => ({
  kind: kind.value === ALL ? null : (kind.value as ConnectionViewKind),
  from: dayOf(from.value),
  to: dayOf(to.value),
  user: person.value?.id ?? null,
}));
const filtered = computed(() => kind.value !== ALL || !!from.value || !!to.value || !!person.value);
// What the filters ask for, as text: a keystroke that changes nothing asked fetches nothing.
const filterKey = computed(() => JSON.stringify(filters.value));
const badRange = computed(() => !!filters.value.from && !!filters.value.to && filters.value.from > filters.value.to);

// Back to the first page whenever a filter changes.
watch(filterKey, () => (page.value = 1));

const { data, status, error, refresh } = await useAsyncData(
  useScreenKey("connections-audit"),
  () => (badRange.value ? Promise.resolve({ views: [], total: 0, page: 1, limit: LIMIT }) : api.audit(filters.value, page.value, LIMIT)),
  { server: false, watch: [filterKey, page], default: () => ({ views: [] as ConnectionAuditRow[], total: 0, page: 1, limit: LIMIT }) }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const errorText = computed(() => (error.value ? connectionErrorOf(error.value, "The audit could not be loaded.").message : null));
const views = computed(() => data.value?.views ?? []);
const total = computed(() => data.value?.total ?? 0);
const pages = computed(() => Math.max(1, Math.ceil(total.value / LIMIT)));
const csvUrl = computed(() => api.auditCsvUrl(filters.value));

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

function clearFilters() {
  kind.value = ALL;
  from.value = to.value = "";
  person.value = null;
}

</script>

<template>
  <section class="space-y-4" aria-label="Connections audit" data-testid="connections-audit">
    <p class="text-sm t-text-muted">
      Every time someone opens door activity, people, doors, an entry photo or a camera, it is recorded here, admins included. Kept for two years.
    </p>

    <div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
      <div class="col-span-2 grid gap-1 sm:w-48">
        <Label for="audit-kind" class="text-xs t-text-muted">What</Label>
        <Select v-model="kind">
          <AppSelectTrigger id="audit-kind" class="w-full rounded-full" aria-label="Kind of view"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Everything</SelectItem>
            <SelectItem v-for="k in CONNECTION_VIEW_KINDS" :key="k" :value="k">{{ VIEW_KIND_LABELS[k] }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div class="grid gap-1 sm:w-40">
        <Label for="audit-from" class="text-xs t-text-muted">From</Label>
        <DateInput id="audit-from" v-model="from" :max="to || undefined" />
      </div>
      <div class="grid gap-1 sm:w-40">
        <Label for="audit-to" class="text-xs t-text-muted">To</Label>
        <DateInput id="audit-to" v-model="to" :min="from || undefined" />
      </div>
      <div class="col-span-2 flex flex-wrap items-center gap-2 sm:ml-auto">
        <span v-if="person" class="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm" data-testid="audit-person">
          {{ person.name }}
          <ActionButton size="xs" class="-my-0.5 -mr-1" :title="`Show everyone, not only ${person.name}`" @click="person = null">
            <template #icon><Icon name="lucide:x" class="size-3.5" /></template>
          </ActionButton>
        </span>
        <AppButton v-if="filtered" variant="ghost" size="sm" @click="clearFilters">Clear filters</AppButton>
        <AppButton as="a" :href="csvUrl" variant="outline" size="sm" download data-testid="audit-csv">
          <Icon name="lucide:download" class="size-4 mr-1.5" />
          Export CSV
        </AppButton>
      </div>
    </div>
    <p v-if="badRange" role="alert" class="text-sm text-destructive">The start date is after the end date.</p>

    <div v-if="errorText" class="ios-card">
      <AppEmptyState icon="lucide:scroll-text" title="The audit isn't available" :description="errorText" size="sm">
        <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
      </AppEmptyState>
    </div>
    <div v-else-if="pending && !views.length" class="py-12 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the audit" /></div>
    <div v-else-if="!views.length" class="ios-card">
      <AppEmptyState
        icon="lucide:scroll-text"
        :title="filtered ? 'No view matches' : 'Nothing opened yet'"
        :description="filtered ? 'Try another filter or date range.' : 'When someone opens door activity, people, doors or a photo, it shows here.'"
        size="sm"
      />
    </div>
    <template v-else>
      <ul class="ios-card divide-y" :aria-busy="pending" data-testid="audit-rows">
        <li v-for="v in views" :key="v.id" class="px-4 py-3 grid gap-0.5 sm:grid-cols-[11rem_1fr_auto] sm:items-center sm:gap-4" :data-audit-kind="v.kind">
          <span class="text-xs t-text-muted tabular-nums">{{ when(v.at) }}</span>
          <span class="min-w-0 text-sm">
            <!-- allow-raw-button: a name that filters the list, a text link -->
            <button
              v-if="v.user"
              type="button"
              class="font-medium t-text hover:underline underline-offset-2"
              :aria-label="`Show only ${v.user.name}'s views`"
              @click="person = v.user"
            >{{ v.user.name }}</button>
            <span v-else class="t-text-muted">A removed account</span>
            <span class="t-text-secondary"> opened {{ v.kindLabel.toLowerCase() }}</span>
            <span v-if="v.subject" class="t-text-muted"> · {{ v.subject }}</span>
          </span>
          <span class="text-xs t-text-muted truncate">{{ v.connection?.label ?? "A removed connection" }}</span>
        </li>
      </ul>
      <nav class="flex items-center justify-between gap-3 text-sm" aria-label="Audit pages">
        <span class="t-text-muted">{{ total.toLocaleString() }} {{ total === 1 ? "view" : "views" }} · page {{ page }} of {{ pages }}</span>
        <span class="flex gap-2">
          <AppButton variant="outline" size="sm" :disabled="page <= 1 || pending" @click="page--">Previous</AppButton>
          <AppButton variant="outline" size="sm" :disabled="page >= pages || pending" @click="page++">Next</AppButton>
        </span>
      </nav>
    </template>
  </section>
</template>
