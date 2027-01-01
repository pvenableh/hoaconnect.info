<script setup lang="ts">
/**
 * Setup › Connections (docs/spec-connections.md, "Pages"): admins link the
 * community's door-access and camera systems.
 *
 * - **Connections**: a card per category (Building access, Cameras). Each
 *   shows its add-on (on or off, with a button to change it, as storage's)
 *   and its connections: label, provider, status, the last four of the saved
 *   token, last ok and last error. Add a connection in a sheet; per row:
 *   Test (the outcome beside the row), Pause or Resume, Replace credentials,
 *   Rename, Delete (behind a confirm).
 * - **Audit**: who opened what, when (ConnectionAudit).
 *
 * Credentials are write-only: nothing here shows one, and the route answers
 * only `secret_hint`. Reading this page logs no view.
 */
import { toast } from "vue-sonner";
import type { Connection, ConnectionAddonKey, ConnectionTestOutcome } from "#core/app/composables/useConnections";
import { ADDONS } from "#core/shared/billing/addons";
import { CONNECTION_CATEGORIES, PROVIDER_LABELS, type ConnectionCategory } from "#core/shared/connections/records";

const route = useRoute();
const router = useRouter();
const api = useConnections();
const { confirm, prompt } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
await useSelectedOrg();

type View = "connections" | "audit";
const view = computed<View>({
  get: () => (route.query.tab === "audit" ? "audit" : "connections"),
  set: (v) => void router.replace({ query: { ...route.query, tab: v === "audit" ? "audit" : undefined } }),
});
const segments = [
  { value: "connections", label: "Connections", icon: "lucide:plug" },
  { value: "audit", label: "Audit", icon: "lucide:scroll-text" },
];

/** The cards on this page: categories bought as add-ons. Bank feeds are gated by the finance level. */
const ADDON_CATEGORIES = CONNECTION_CATEGORIES.filter((c) => c !== "bank_feed" && c !== "accounting");
const ADDON_OF: Partial<Record<ConnectionCategory, ConnectionAddonKey>> = { access_control: "connection_access", cameras: "connection_cameras" };
const CARD: Record<ConnectionCategory, { icon: string; title: string; blurb: string; none: string }> = {
  access_control: {
    icon: "lucide:door-open",
    title: "Building access",
    blurb: "Door activity, entry photos, people and doors from your door-access system, for admins and whoever works Building access.",
    none: "No door-access system connected yet.",
  },
  cameras: {
    icon: "lucide:cctv",
    title: "Cameras",
    blurb: "Camera snapshots and a link to your camera system's own live view, for the same people.",
    none: "No camera system connected yet.",
  },
  // Bank feeds are set up on their own page (a later step); no card here.
  bank_feed: { icon: "lucide:landmark", title: "Bank feed", blurb: "", none: "No bank connected yet." },
  // QuickBooks has its own page (docs/spec-quickbooks.md step 12); no card here.
  accounting: { icon: "lucide:calculator", title: "Accounting", blurb: "", none: "No accounting system connected yet." },
};

const { data, status, error, refresh } = await useAsyncData(useScreenKey("connections-setup"), () => api.setup(), {
  server: false,
  default: () => ({ connections: [] as Connection[], addons: { access_control: false, cameras: false }, providers: [] }),
});
const pending = computed(() => status.value === "idle" || status.value === "pending");
const loadError = computed(() => (error.value ? connectionErrorOf(error.value, "Connections could not be loaded.") : null));
// Only admins reach this page (middleware); a refusal anyway means the session changed.
watch(loadError, (e) => {
  if (e?.hidden || e?.status === 403) void navigateTo(buildOrgPath("/"));
});

const byCategory = (c: ConnectionCategory) => (data.value?.connections ?? []).filter((x) => x.category === c);
const addonOn = (c: ConnectionCategory) => data.value?.addons?.[c] === true;
const providers = computed(() => data.value?.providers ?? []);
const price = (c: ConnectionCategory) => `$${ADDONS[ADDON_OF[c]].monthlyPrice}/month`;

// ── Add-on toggle ────────────────────────────────────────────────────────────
const addonSaving = useSaving({ rows: true });
const addonError = reactive<Partial<Record<ConnectionCategory, string>>>({});

async function toggleAddon(c: ConnectionCategory) {
  const turningOn = !addonOn(c);
  const live = byCategory(c).filter((x) => x.status !== "paused").length;
  if (!turningOn) {
    const ok = await confirm({
      title: `Turn off ${CARD[c].title}?`,
      body: live
        ? `Its ${live === 1 ? "connection is" : `${live} connections are`} paused and nobody can open its data. The credentials are kept for 90 days, so turning it back on within that time needs no re-entry.`
        : "Nobody can open this kind of data until it is turned back on.",
      confirmLabel: "Turn off",
      destructive: true,
    });
    if (!ok) return;
  }
  await addonSaving.run(c, async () => {
    delete addonError[c];
    try {
      const res = await api.setAddon(ADDON_OF[c], turningOn);
      toast.success(turningOn ? `${CARD[c].title} turned on` : res.paused ? `${CARD[c].title} turned off; ${res.paused} paused` : `${CARD[c].title} turned off`);
      await refresh();
    } catch (e) {
      addonError[c] = addonToggleErrorOf(e);
    }
  });
}

// ── Sheets ───────────────────────────────────────────────────────────────────
const sheetOpen = ref(false);
const sheetCategory = ref<ConnectionCategory>("access_control");
const replacing = ref<Connection | null>(null);
function addTo(c: ConnectionCategory) {
  sheetCategory.value = c;
  replacing.value = null;
  sheetOpen.value = true;
}
function replaceCredentials(x: Connection) {
  sheetCategory.value = x.category;
  replacing.value = x;
  sheetOpen.value = true;
}

// ── Row actions ──────────────────────────────────────────────────────────────
const rowSaving = useSaving({ rows: true });
const outcomes = reactive<Record<string, { ok: boolean; text: string }>>({});
const rowError = reactive<Record<string, string>>({});

function patchLocal(x: Connection) {
  if (!data.value) return;
  data.value = { ...data.value, connections: data.value.connections.map((c) => (c.id === x.id ? x : c)) };
}

async function runRow<T>(x: Connection, button: "test" | "more", work: () => Promise<T>, fallback: string): Promise<T | null> {
  const done = await rowSaving.run(
    x.id,
    async () => {
      delete rowError[x.id];
      try {
        return await work();
      } catch (e) {
        rowError[x.id] = connectionErrorOf(e, fallback).message;
        return null;
      }
    },
    { button },
  );
  return done ?? null;
}

async function test(x: Connection) {
  delete outcomes[x.id];
  const res = await runRow<ConnectionTestOutcome>(x, "test", () => api.test(x.id), "The connection could not be tested.");
  if (!res) return;
  outcomes[x.id] = res.ok ? { ok: true, text: "Connected. It answered just now." } : { ok: false, text: res.message || "It didn't answer." };
  patchLocal(res.connection);
}

async function setPaused(x: Connection, paused: boolean) {
  if (paused) {
    const ok = await confirm({
      title: `Pause ${x.label}?`,
      body: "Nobody can open its data until it is resumed. The credentials are kept for 90 days.",
      confirmLabel: "Pause",
    });
    if (!ok) return;
  }
  const res = await runRow(x, "more", () => api.update(x.id, { status: paused ? "paused" : "active" }), paused ? "The connection could not be paused." : "The connection could not be resumed.");
  if (!res) return;
  delete outcomes[x.id];
  patchLocal(res.connection);
  toast.success(paused ? `${x.label} paused` : `${x.label} resumed`);
}

async function rename(x: Connection) {
  await prompt({
    title: "Rename connection",
    label: "Name",
    defaultValue: x.label,
    confirmLabel: "Rename",
    // The name is written with the dialog still open, so a refusal keeps what was typed.
    save: async (next) => {
      if (!next || next === x.label) return;
      try {
        patchLocal((await api.update(x.id, { label: next })).connection);
      } catch (e) {
        throw new Error(connectionErrorOf(e, "The connection could not be renamed.").message, { cause: e });
      }
    },
  });
}

async function remove(x: Connection) {
  const ok = await confirm({
    title: `Delete ${x.label}?`,
    body: "Its saved credentials are deleted with it and can't be recovered; to connect again, enter them anew. The audit keeps its record of who looked.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;
  await runRow(
    x,
    "more",
    async () => {
      await api.remove(x.id);
      toast.success(`${x.label} deleted`);
      await refresh();
    },
    "The connection could not be deleted.",
  );
}

// ── Display ──────────────────────────────────────────────────────────────────
const STATUS: Record<string, { text: string; tone: "good" | "neutral" | "bad" }> = {
  active: { text: "On", tone: "good" },
  paused: { text: "Paused", tone: "neutral" },
  failing: { text: "Needs attention", tone: "bad" },
};
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : null;

// On a phone (plan 2.8) each connection reads as status; adding, testing and the audit stay at the desk.
const phone = usePhoneLayout();
const ROW_STATUS = { good: "ok", neutral: "neutral", bad: "bad" } as const;
const rowMeta = (x: Connection) =>
  [PROVIDER_LABELS[x.provider] ?? x.provider, when(x.last_ok_at) ? `Last answered ${when(x.last_ok_at)}` : "Not reached yet", x.last_error ? `Last error: ${x.last_error}` : null]
    .filter(Boolean)
    .join(" · ");

useHead({ title: "Connections" });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/settings')"
        back-label="Settings"
        title="Connections"
        description="Link the door-access and camera systems your community already uses. Credentials are sealed on our server and never shown again, and every look at the data is recorded."
      />

      <AppTabLine v-if="!phone" v-model="view" :items="segments" label="Connections views" />

      <AppDeskOnly v-if="phone" label="Manage connections on a computer" hint="Open it on a computer to add, test or change a connection.">
        <div v-if="pending && !data?.providers.length" class="py-16 flex justify-center">
          <span class="spinner-ios" role="status" aria-label="Loading connections" />
        </div>
        <AppGroupedList
          v-else-if="loadError && !loadError.hidden"
          empty
          empty-icon="lucide:plug"
          empty-title="Connections aren't available"
          :empty-description="loadError.message"
        />
        <template v-else>
        <AppGroupedList v-for="c in ADDON_CATEGORIES" :key="c" as="ul" :aria-label="CARD[c].title" :data-category-phone="c">
          <li><AppGroupedRow :icon="CARD[c].icon" :title="CARD[c].title" :trailing="addonOn(c) ? 'Add-on on' : 'Add-on off'" :meta="byCategory(c).length ? undefined : CARD[c].none" /></li>
          <li v-for="x in byCategory(c)" :key="x.id" :data-connection="x.id">
            <AppGroupedRow
              :title="x.label"
              :meta="rowMeta(x)"
              :status="ROW_STATUS[STATUS[x.status]?.tone ?? 'neutral']"
              :status-label="STATUS[x.status]?.text ?? x.status"
              :trailing="STATUS[x.status]?.text ?? x.status"
            />
          </li>
        </AppGroupedList>
        </template>
      </AppDeskOnly>

      <template v-else-if="view === 'connections'">
        <div v-if="pending && !data?.providers.length" class="py-16 flex justify-center">
          <span class="spinner-ios" role="status" aria-label="Loading connections" />
        </div>
        <div v-else-if="loadError && !loadError.hidden" class="ios-card">
          <AppEmptyState icon="lucide:plug" title="Connections aren't available" :description="loadError.message" size="sm">
            <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
          </AppEmptyState>
        </div>

        <!-- One card per kind of system, side by side from 1280px. -->
        <div v-else class="grid gap-6 xl:grid-cols-2 xl:items-start">
          <section
            v-for="c in ADDON_CATEGORIES"
            :key="c"
            class="ios-card p-4 sm:p-6 space-y-4"
            :aria-labelledby="`conn-card-${c}`"
            :data-category="c"
          >
            <header class="flex flex-col gap-3 sm:flex-row sm:items-start">
              <span class="size-10 shrink-0 rounded-xl t-bg-subtle flex items-center justify-center" aria-hidden="true">
                <Icon :name="CARD[c].icon" class="size-5 t-text-muted" />
              </span>
              <div class="min-w-0 flex-1 space-y-1">
                <h2 :id="`conn-card-${c}`" class="type-card t-text flex items-center gap-2">
                  {{ CARD[c].title }}
                  <span
                    class="rounded-md px-2 py-0.5 text-xs font-medium"
                    :class="addonOn(c) ? 'bg-success/15 text-success' : 't-bg-subtle t-text-muted'"
                    :data-addon-state="addonOn(c) ? 'on' : 'off'"
                  >{{ addonOn(c) ? "Add-on on" : "Add-on off" }}</span>
                </h2>
                <p class="text-sm t-text-muted">{{ CARD[c].blurb }} A paid add-on, {{ price(c) }}.</p>
              </div>
              <AppButton
                :variant="addonOn(c) ? 'outline' : 'default'"
                size="sm"
                class="self-start shrink-0"
                :saving="addonSaving.is(c)"
                :data-addon-toggle="c"
                @click="toggleAddon(c)"
              >
                {{ addonOn(c) ? "Turn off" : "Turn on" }}
              </AppButton>
            </header>
            <p v-if="addonError[c]" role="alert" class="text-sm text-destructive" :data-addon-error="c">{{ addonError[c] }}</p>

            <ul v-if="byCategory(c).length" class="divide-y rounded-xl border">
              <li v-for="x in byCategory(c)" :key="x.id" class="p-3 sm:p-4 space-y-2" :data-connection="x.id">
                <div class="flex items-start gap-3">
                  <div class="min-w-0 flex-1">
                    <p class="font-medium t-text flex flex-wrap items-center gap-2">
                      <span class="truncate">{{ x.label }}</span>
                      <AppStatusDot :tone="STATUS[x.status]?.tone ?? 'neutral'" :label="STATUS[x.status]?.text ?? x.status" :data-status="x.status" />
                    </p>
                    <p class="text-sm t-text-muted">
                      {{ PROVIDER_LABELS[x.provider] ?? x.provider }}
                      <template v-if="x.secret_hint"> · token …{{ x.secret_hint }}</template>
                    </p>
                    <p class="text-xs t-text-muted">
                      <template v-if="when(x.last_ok_at)">Last answered {{ when(x.last_ok_at) }}</template>
                      <template v-else>Not reached yet</template>
                    </p>
                    <p v-if="x.last_error" class="text-xs text-destructive">Last error: {{ x.last_error }}</p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1">
                    <AppButton size="sm" variant="outline" :saving="rowSaving.is(x.id, 'test')" saving-label="Testing…" :disabled="rowSaving.is(x.id) || !addonOn(c)" :data-test-connection="x.id" @click="test(x)">Test</AppButton>
                    <DropdownMenu>
                      <DropdownMenuTrigger as-child>
                        <AppButton variant="ghost" size="icon-sm" :saving="rowSaving.is(x.id, 'more')" saving-label="…" :disabled="rowSaving.is(x.id)" :aria-label="`More actions for ${x.label}`" :data-more="x.id">
                          <Icon name="lucide:ellipsis" />
                        </AppButton>
                      </DropdownMenuTrigger>
                      <AppDropdownMenuContent align="end">
                        <DropdownMenuItem v-if="x.status === 'paused'" :disabled="!addonOn(c)" @select="setPaused(x, false)">
                          <Icon name="lucide:play" class="w-4 h-4 mr-2" /> Resume
                        </DropdownMenuItem>
                        <DropdownMenuItem v-else @select="setPaused(x, true)">
                          <Icon name="lucide:pause" class="w-4 h-4 mr-2" /> Pause
                        </DropdownMenuItem>
                        <DropdownMenuItem v-if="providers.find((p) => p.provider === x.provider)?.credentialFields.length" :disabled="!addonOn(c)" @select="replaceCredentials(x)">
                          <Icon name="lucide:key-round" class="w-4 h-4 mr-2" /> Replace credentials
                        </DropdownMenuItem>
                        <DropdownMenuItem @select="rename(x)">
                          <Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Rename
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem class="text-destructive" @select="remove(x)">
                          <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" /> Delete
                        </DropdownMenuItem>
                      </AppDropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                <p
                  v-if="outcomes[x.id]"
                  role="status"
                  class="text-sm flex items-center gap-1.5"
                  :class="outcomes[x.id]!.ok ? 'text-success' : 'text-destructive'"
                  :data-test-outcome="outcomes[x.id]!.ok ? 'ok' : 'failed'"
                >
                  <Icon :name="outcomes[x.id]!.ok ? 'lucide:check-circle-2' : 'lucide:alert-circle'" class="size-4 shrink-0" />
                  {{ outcomes[x.id]!.text }}
                </p>
                <p v-if="rowError[x.id]" role="alert" class="text-sm text-destructive">{{ rowError[x.id] }}</p>
              </li>
            </ul>
            <p v-else class="text-sm t-text-muted">{{ CARD[c].none }}</p>

            <div class="flex flex-wrap items-center gap-3">
              <AppButton size="sm" variant="outline" :disabled="!addonOn(c)" :data-add="c" @click="addTo(c)">
                <Icon name="lucide:plus" class="size-4 mr-1.5" />
                Add a connection
              </AppButton>
              <span v-if="!addonOn(c)" class="text-xs t-text-muted">Turn the add-on on first.</span>
              <NuxtLink
                v-else-if="c === 'access_control' && byCategory(c).length"
                :to="buildOrgPath('/security')"
                class="text-sm underline underline-offset-2 t-text-secondary"
              >Open Building access</NuxtLink>
            </div>
          </section>
        </div>
      </template>

      <ConnectionsConnectionAudit v-else />
    </PageContainer>

    <ConnectionsConnectionSheet
      v-model:open="sheetOpen"
      :category="sheetCategory"
      :providers="providers"
      :replacing="replacing"
      @saved="refresh()"
    />
  </div>
</template>
