<script setup lang="ts">
/**
 * The workspace design system, on one page.
 *
 * This is the contract: every primitive and composite the admin and auth
 * surfaces are built from, rendered in the real theme, in both light and dark.
 * When a phase of the refresh changes a primitive, it changes here in the same
 * commit — so "did that break anything?" is one page away rather than a crawl
 * through eighty screens.
 *
 * View at /ui-kit on the main domain. Standalone (no app shell, no org context).
 */
import { visibleVerbs } from "#core/shared/create-verbs";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import type { SelectionAction } from "~/components/App/selection";
import { toast } from "vue-sonner";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import {
  TINT_SWATCHES,
  accentCssVars,
  resolveTint,
  swatchAccent,
  type TintSwatchId,
} from "#core/shared/branding/accent";

definePageMeta({ layout: false });

// Every create verb, as an admin with every module on would see them.
const kitVerbs = visibleVerbs({ isAdmin: true, isEnabled: () => true });
// "Helps with" (docs/spec-delegation.md): the switches DelegationHelperAreaSwitches
// renders on a member's sheet and a team page, here with local state.
const kitHelps = ref<Record<string, boolean>>({ projects: true });
useHead({ title: "UI Kit — HOA Connect design system" });

// The showcase renders the real workspace theme, so what you see here is what
// admin and auth actually get — that is the whole point of it as a contract.
const appearance = useWorkspaceAppearance();

// The tint, previewed through the REAL resolver (resolveTint, accent.ts): the
// same six swatches and the same Tint switch a person has in Appearance, with
// a stand-in community colour for the first swatch. Glass (rims, halos, the
// active thumb), ink (buttons, links, focus rings) and the hover move
// together, exactly as they do in the app. Nothing here is saved: the page
// writes the variables itself and hands the person's own tint back on leave.
const KIT_COMMUNITY = "#B8956C";
const kitTintOn = ref(true);
const kitTab = ref("all");
const kitTabs = [
  { value: "all", label: "All", count: 13 },
  { value: "owners", label: "Owners", count: 9 },
  { value: "tenants", label: "Tenants", count: 4 },
  { value: "archived", label: "Archived" },
];
const kitFacts = [
  { value: 13, noun: "people" },
  { value: 6, noun: "units", to: "/ui-kit" },
  { value: 2, noun: "need follow-up", tone: "warn" as const },
];
const kitSplit = [
  { label: "Add member", icon: "lucide:user-plus", description: "One person, by hand" },
  { label: "Invite by email", icon: "lucide:mail" },
  { label: "Import a list", icon: "lucide:upload" },
];
// Shapes (docs/plan-glass-shapes.md §3): every tier and size of AppButton.
const kitShapeVariants = [
  { variant: "default", label: "Primary" },
  { variant: "destructive", label: "Destructive" },
  { variant: "outline", label: "Outline" },
  { variant: "secondary", label: "Secondary" },
  { variant: "ghost", label: "Ghost" },
] as const;
const kitShapeSizes = [
  { size: "xs", label: "Extra small" },
  { size: "sm", label: "Small" },
  { size: "default", label: "Default" },
  { size: "lg", label: "Large" },
] as const;
const kitIconSizes = ["icon-xs", "icon-sm", "icon", "icon-lg"] as const;
const kitMore = [
  { label: "Export", icon: "lucide:download" },
  { label: "Delete all", icon: "lucide:trash-2", danger: true },
];
const kitSwatch = ref<TintSwatchId>("community");
const kitSwatches = computed(() =>
  TINT_SWATCHES.map((s) => {
    const ink = swatchAccent(s.id, KIT_COMMUNITY).ink[appearance.isDark.value ? "dark" : "light"];
    return { id: s.id, label: s.id === "community" ? "Community (stand-in)" : s.label, color: `hsl(${ink.h} ${ink.s}% ${ink.l}%)` };
  }),
);

// Written onto <html>, exactly where the appearance layer writes them — NOT onto
// this page's root div. Custom properties resolve at their DECLARATION site, and
// `--primary` is declared on `html` as `var(--theme-accent-primary)`; overriding
// that variable on a descendant re-tints the glass but leaves every button and
// focus ring on the old colour. Writing to <html> is both correct and the honest
// test, since it exercises the real code path.
watchEffect(() => {
  if (!import.meta.client) return;
  const t = resolveTint({ on: kitTintOn.value, swatch: kitSwatch.value }, appearance.isDark.value ? "dark" : "light", KIT_COMMUNITY);
  const html = document.documentElement;
  for (const [k, v] of Object.entries(accentCssVars(t.glass, t.ink, t.inkHover))) html.style.setProperty(k, v);
  html.dataset.tint = t.on ? "on" : "off";
  if (t.ground) html.style.setProperty("--glass-solid", t.ground);
  else html.style.removeProperty("--glass-solid");
});

// Hand the accent back when leaving, or the preview colour follows the user out
// of the style guide and into the app.
onUnmounted(() => appearance.apply());

const demoLoading = ref(true);
const replayLoad = () => {
  demoLoading.value = true;
  setTimeout(() => (demoLoading.value = false), 2600);
};
onMounted(() => setTimeout(() => (demoLoading.value = false), 2600));

// ── Live demos ──────────────────────────────────────────────────────────────
// The page-level control keeps its selection in `?tab=` via router.replace, so
// the view is linkable and survives a refresh, but Back still leaves the page
// instead of walking through tabs the user merely glanced at.
const segment = useTabQuery({
  values: ["overview", "activity", "spend", "archived"],
  fallback: "overview",
});
const segmentItems = [
  { value: "overview", label: "Overview", icon: "lucide:layout-dashboard" },
  { value: "activity", label: "Activity", icon: "lucide:activity", count: 12 },
  { value: "spend", label: "AI spend", icon: "lucide:sparkles" },
  { value: "archived", label: "Archived", disabled: true },
];

const countValue = ref(1284);
const revealKey = ref(0);

// Marks demo data
const marksSpark = [12, 14, 13, 17, 16, 21, 19, 24, 23, 27, 26, 31];
const marksTrackSteps = [
  { key: "filed", label: "Filed" },
  { key: "review", label: "Review" },
  { key: "approved", label: "Approved" },
  { key: "done", label: "Done" },
];
const marksHeat: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 365; i += 1) {
    if ((i * 37) % 11 < 4) out[new Date(start + i * 864e5).toISOString().slice(0, 10)] = ((i * 13) % 7) + 1;
  }
  return out;
})();

// Motion kit B
const kitSheetOpen = ref(false);
// AppSwipeRow: instant verbs (Undo is the caller's toast) and a sheet verb.
const swipeLog = ref("Swipe a row on a phone, or use its ⋯.");
const swipeDemoActions = {
  read: { label: "Read", icon: "lucide:mail-open", tone: "accent", run: () => void (swipeLog.value = "Marked read (Undo would show here).") },
  done: { label: "Done", icon: "lucide:check", tone: "accent", run: () => void (swipeLog.value = "Marked done (Undo would show here).") },
  assign: { label: "Assign", icon: "lucide:user-plus", tone: "neutral", opensSheet: true, run: () => void (swipeLog.value = "Would open the Assign sheet.") },
  hide: { label: "Hide", icon: "lucide:eye-off", tone: "danger", run: () => void (swipeLog.value = "Hidden (Undo would show here).") },
} satisfies Record<string, SwipeAction>;
const shared = useSharedElement();
const sharedTile = ref<HTMLElement | null>(null);
const sharedOpen = ref(false);
const sharedPanel = ref<HTMLElement | null>(null);
async function openShared() {
  shared.capture(sharedTile.value);
  sharedOpen.value = true;
  await nextTick();
  shared.grow(sharedPanel.value);
}
async function closeShared() {
  await shared.shrink(sharedPanel.value);
  sharedOpen.value = false;
}

const filterSegment = ref("all");
const filterItems = [
  { value: "all", label: "All" },
  { value: "owners", label: "Owners" },
  { value: "tenants", label: "Tenants" },
];

const sheetOpen = ref(false);
const switchOn = ref(true);
const showEmpty = ref(false);

const columns = [
  { key: "name", label: "Member", sortable: true },
  { key: "unit", label: "Unit", sortable: true },
  { key: "type", label: "Type", hideOnMobile: true },
  { key: "balance", label: "Balance", align: "right" as const, sortable: true },
];
// `row-class` is for the case where the row's state, not one cell's, is the
// point — an overdue balance tints the whole line rather than one number.
const memberRowClass = (row: (typeof members)[number]) =>
  row.balance < 0 ? "bg-destructive/[0.06]" : undefined;

const members = [
  { id: 1, name: "Dana Whitfield", unit: "4B", type: "Owner", balance: 0 },
  { id: 2, name: "Marcus Lee", unit: "2A", type: "Tenant", balance: 240 },
  { id: 3, name: "Priya Raman", unit: "7C", type: "Owner", balance: -120 },
  { id: 4, name: "Tom Alvarez", unit: "1D", type: "Owner", balance: 85 },
];

// ── Resource index ──────────────────────────────────────────────────────────
// The scaffold (docs/spec-resource-scaffold.md) on the same members: a real
// useResource handle with a local loader, since the kit has no org. Row click
// opens the sheet here; on a real page it opens the resource's panel.
const kitResourceEmpty = ref(false);
const kitResource = useResource<(typeof members)[number]>(
  {
    key: "kit-members",
    rowKey: (m) => String(m.id),
    load: async () => (kitResourceEmpty.value ? [] : members),
    search: (m) => [m.name, m.unit, m.type],
    statuses: [
      { value: "all", label: "All" },
      { value: "owners", label: "Owners", match: (m) => m.type === "Owner" },
      { value: "tenants", label: "Tenants", match: (m) => m.type === "Tenant" },
    ],
    filters: {
      balance: { initial: "any", match: (m, v) => (v === "owing" ? m.balance > 0 : m.balance <= 0) },
    },
  },
  { orgId: ref("kit") },
);
// Selection verbs (W5.1): Message sends, so it confirms with the count; Copy
// Names runs at once. On a phone: header ⋯ → Select, or hold a row.
const kitBulkActions: SelectionAction[] = [
  { label: "Message", icon: "lucide:mail", outward: true, run: () => toast.success(`Messaged ${kitResource.selected.length}`) },
  { label: "Copy Names", icon: "lucide:copy", run: () => toast.success(`Copied ${kitResource.selected.length}`) },
];
const toggleKitResourceEmpty = async () => {
  kitResourceEmpty.value = !kitResourceEmpty.value;
  await kitResource.refresh();
};

// ── Grouped index ───────────────────────────────────────────────────────────
// The same scaffold with `group` and `groups`: sticky headers per section. Three
// groups of six, so there is enough to scroll for the headers to show they stick.
const kitJobs = [
  ["finance", "Sends dues statements", "Monthly"], ["finance", "Deposits funds", "Weekly"],
  ["finance", "Reconciles bank statements", "Monthly"], ["finance", "Prepares the annual budget", "Annual"],
  ["finance", "Pays vendors", "Continuous"], ["finance", "Files the tax return", "Annual"],
  ["building", "Walks the building", "Weekly"], ["building", "Pest control", "Monthly"],
  ["building", "Roof and drainage checks", "Quarterly"], ["building", "Landscaping", "Weekly"],
  ["building", "Pool and courtyard", "Weekly"], ["building", "Trash and recycling", "Weekly"],
  ["safety", "Elevator service", "Monthly"], ["safety", "Fire inspections", "Annual"],
  ["safety", "Backflow inspection", "Annual"], ["safety", "Hurricane prep", "Annual"],
  ["safety", "Keys and fobs", "Continuous"], ["safety", "After-hours emergencies", "As needed"],
].map(([section, job, cadence], i) => ({
  id: i + 1,
  section: section!,
  job: job!,
  cadence: cadence!,
  holder: ["Treasurer", "Acme Elevator & Fire Protection Services", "Unassigned", "City of Miami Beach Building Department"][i % 4]!,
}));
const kitJobColumns = [
  { key: "job", label: "Job", sortable: true },
  { key: "holder", label: "Who" },
  { key: "cadence", label: "Cadence", hideOnMobile: true },
];
// Two lines per record, the same at every width: for rows that carry something long.
const kitStacked = ref(false);
const kitStack = { primary: "job", meta: ["holder", "cadence"], bare: ["holder"] };
const kitJobGroups = [
  { key: "finance", label: "Finance" },
  { key: "building", label: "Building" },
  { key: "safety", label: "Mechanical and safety" },
];
const kitGrouped = useResource<(typeof kitJobs)[number]>(
  {
    key: "kit-grouped",
    rowKey: (r) => String(r.id),
    load: async () => kitJobs,
    search: (r) => [r.job, r.cadence],
  },
  { orgId: ref("kit") },
);

// ── Charts ──────────────────────────────────────────────────────────────────
// Fixed sample data, not random: the point of the page is that a change to a
// chart primitive is visible as a DIFF, and a chart that redraws itself
// differently on every reload can't show you one.
const chartCurrency = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);

const trendSeries = [
  { key: "sent", label: "Sent" },
  { key: "opened", label: "Opened" },
];
const trendData = [
  { label: "Mon", sent: 120, opened: 58 },
  { label: "Tue", sent: 96, opened: 61 },
  { label: "Wed", sent: 141, opened: 84 },
  { label: "Thu", sent: 88, opened: 40 },
  { label: "Fri", sent: 132, opened: 77 },
  { label: "Sat", sent: 41, opened: 19 },
  { label: "Sun", sent: 36, opened: 22 },
];

const barSeries = [
  { key: "untouched", label: "Not started", color: "var(--chart-3)" },
  { key: "working", label: "In progress", color: "var(--chart-1)" },
  { key: "waiting", label: "Waiting", color: CHART_STATUS_VARS.muted },
];
const barData = [
  { label: "Maintenance", untouched: 6, working: 3, waiting: 1 },
  { label: "ARC", untouched: 2, working: 4, waiting: 2 },
  { label: "Violation", untouched: 1, working: 0, waiting: 0 },
  { label: "Complaint", untouched: 3, working: 1, waiting: 0 },
];

// One series, coloured per bar: the bucket IS the category, and the two oldest
// buckets ride the status tokens because red here means overdue, not "the
// fifth thing".
const ageingSeries = [{ key: "amount", label: "Outstanding" }];
const ageingData = [
  { label: "Not yet due", amount: 4200, color: CHART_STATUS_VARS.muted },
  { label: "1–30 days", amount: 2400, color: "var(--chart-3)" },
  { label: "31–60 days", amount: 900, color: CHART_STATUS_VARS.warn },
  { label: "61–90 days", amount: 450, color: CHART_STATUS_VARS.severe },
  { label: "90 days +", amount: 1250, color: CHART_STATUS_VARS.bad },
];

const donutSeries = [
  { key: "owner", label: "Owner-occupied", color: "var(--chart-1)" },
  { key: "tenant", label: "Tenanted", color: "var(--chart-3)" },
  { key: "vacant", label: "Vacant", color: CHART_STATUS_VARS.muted },
];
const donutValues = { owner: 18, tenant: 9, vacant: 1 };

// Dates are built from a fixed anchor rather than "today", for the same
// no-moving-diff reason. The Today marker only draws when it falls in range,
// so it is present here by construction.
const timelineAnchor = new Date();
const dayOffset = (days: number) => {
  const d = new Date(timelineAnchor);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
const timelineItems = [
  { id: "1", label: "Q1 board meeting", row: "Board", start: dayOffset(-150), color: "var(--chart-1)" },
  { id: "2", label: "Q2 board meeting", row: "Board", start: dayOffset(-60), color: "var(--chart-1)" },
  { id: "3", label: "Q3 board meeting", row: "Board", start: dayOffset(30), color: "var(--chart-3)" },
  { id: "4", label: "Annual meeting", row: "Annual", start: dayOffset(-120), color: "var(--chart-1)" },
  { id: "5", label: "Roof replacement", row: "Projects", start: dayOffset(-40), end: dayOffset(25), color: "var(--chart-4)" },
  { id: "6", label: "Lobby refresh", row: "Projects", start: dayOffset(45), end: dayOffset(95), color: "var(--chart-5)" },
];

const stats = [
  { label: "Collected this month", value: "$18,420", icon: "lucide:dollar-sign", trend: 8 },
  { label: "Outstanding dues", value: "$4,200", icon: "lucide:alert-circle", trend: 12, trendPositive: false },
  { label: "Active units", value: "28", icon: "lucide:home" },
  { label: "Open requests", value: "3", icon: "lucide:inbox", trend: -5, trendPositive: false },
];

// Card patterns (plan §3.5): Record tile, Grouped list, Summary strip, Callout.
const kitTiles = [
  { to: "#", title: "4B", subtitle: "Maya Chen", meta: "Owner", status: "ok", statusLabel: "Active" },
  {
    to: "#",
    title: "3B",
    subtitle: "Marcus Webb",
    meta: "Tenant",
    status: "bad",
    statusLabel: "Past due",
    figure: { label: "Balance", value: "$1,180.00", tone: "bad" },
  },
  { to: "#", title: "2A", subtitle: "Vacant", status: "neutral", statusLabel: "Inactive" },
] as const;
const kitStrip = [
  { label: "Units", value: 24 },
  { label: "Occupied", value: 22 },
  { label: "Owing", value: 2, tone: "bad" as const },
  { label: "Owed", value: "$1,592" },
];
const kitPatternsEmpty = ref(false);

const settingsRows = [
  { icon: "lucide:building-2", label: "Association profile", hint: "Name, logo, address" },
  { icon: "lucide:credit-card", label: "Billing & subscription", hint: "Studio plan" },
  { icon: "lucide:users", label: "Members & roles", hint: "34 members" },
];

const typeLadder = [
  { cls: "type-display", name: "type-display", note: "Page title — one per page" },
  { cls: "type-section", name: "type-section", note: "Section heading" },
  { cls: "type-card", name: "type-card", note: "Card & panel titles" },
  { cls: "type-body", name: "type-body", note: "Running text" },
  { cls: "type-meta", name: "type-meta", note: "Timestamps, secondary lines" },
  { cls: "type-micro", name: "type-micro", note: "Metadata labels only" },
  { cls: "type-label", name: "type-label", note: "Form & field labels" },
];

// ── Phase 1a primitives ─────────────────────────────────────────────────────
// Overlays: every one of these renders the glass material with the accent
// focus ring; the browser check (scripts in the Session log) asserts it here.
const kitSelect = ref("owner");
const { confirm } = useConfirm();
const confirmResult = ref("");
const askDelete = async () => {
  const ok = await confirm({
    title: "Delete unit 4B?",
    body: "Its residents stay in the directory; only their unit link is removed.",
    destructive: true,
  });
  confirmResult.value = ok ? "Deleted" : "Kept";
};

// Same strings the raw inputs emitted — the v-model contract the sweep relies on.
const dueDate = ref("2026-11-03");
const meetingAt = ref("2026-11-12T19:30");

const comboValue = ref<string>();
const comboOptions = ["Dana Whitfield", "Marcus Lee", "Priya Raman", "Tom Alvarez"];

const visibleColumns = ref<string[]>(["unit", "balance"]);
const overdueOnly = ref(false);
const kitPage = ref(2);
const sizedSheetOpen = ref(false);

// Spotlight with local sources: the real component, no session needed.
const spotlight = useSpotlight();
const kitDestinations = [
  { key: "members", label: "Members", description: "Owners, tenants, and their contact details.", icon: "lucide:users-round", to: "/ui-kit?go=members", section: "Go to" },
  { key: "units", label: "Units", description: "Units, addresses, and occupancy.", icon: "lucide:door-closed", to: "/ui-kit?go=units", section: "Go to" },
  { key: "documents", label: "Documents", description: "The curated, published document library.", icon: "lucide:file-text", to: "/ui-kit?go=documents", section: "Go to" },
];
const kitSearch = async (q: string) => {
  const needle = q.toLowerCase();
  const items = members
    .filter((m) => m.name.toLowerCase().includes(needle) || m.unit.toLowerCase() === needle)
    .map((m) => ({ id: String(m.id), name: m.name, description: `Unit ${m.unit} · ${m.type}`, to: `/ui-kit?member=${m.id}` }));
  return items.length ? [{ key: "members" as const, label: "Members", icon: "lucide:users-round", items }] : [];
};

// allow-glass-chrome: the kit's swatches of each material, glass ones included
const materials = [
  { cls: "lg lg--clear", label: "lg--clear (glyphs only)" },
  { cls: "lg", label: "lg (regular)" },
  { cls: "lg lg--thick", label: "lg--thick (text)" },
  { cls: "ios-card", label: "ios-card (solid)" },
  { cls: "ios-card card-attention", label: "card-attention" },
  { cls: "glass-edge", label: "glass-edge" },
  { cls: "glass-active-thumb", label: "active-thumb" },
];
</script>

<template>
  <div class="ui-kit min-h-screen t-bg t-text">
    <div class="mx-auto max-w-5xl px-5 py-10 space-y-12">
      <!-- ── Header ───────────────────────────────────────────────────── -->
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p class="type-micro">HOA Connect</p>
          <h1 class="type-display">Design system</h1>
          <p class="type-body">
            The workspace surface: liquid glass, one accent, light and dark.
          </p>
        </div>
        <div class="flex items-center gap-2">
          <AppButton variant="outline" size="sm" @click="appearance.toggle()">
            <Icon :name="appearance.isDark.value ? 'lucide:sun' : 'lucide:moon'" />
            {{ appearance.isDark.value ? "Light" : "Dark" }}
          </AppButton>
          <AppButton variant="outline" size="sm" @click="replayLoad">
            <span class="spinner-ios spinner-ios--sm" />
            Replay load
          </AppButton>
        </div>
      </header>

      <!-- ── Tint ────────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Tint</h2>
        <p class="type-body">
          Each person chooses Tint on or off in Appearance. Off: clear, neutral
          glass, and buttons in the community's colour. On: the glass carries a
          colour and is a little more opaque, picked from this fixed row — the
          community's colour first. Every fixed swatch is graded in light and
          dark by <code>audit:contrast-pairs</code>; the community's is graded
          across the hue wheel. Resolved by <code>resolveTint()</code>.
        </p>
        <div class="flex flex-wrap items-center gap-3 mt-3">
          <AppSegmentedControl
            :model-value="kitTintOn ? 'on' : 'off'"
            :items="[{ value: 'on', label: 'Tint on' }, { value: 'off', label: 'Tint off' }]"
            size="sm"
            label="Tint"
            @update:model-value="(v) => (kitTintOn = v === 'on')"
          />
          <template v-if="kitTintOn">
            <!-- allow-raw-button: a colour swatch in the kit's tint preview -->
            <button
              v-for="sw in kitSwatches"
              :key="sw.id"
              type="button"
              class="w-7 h-7 rounded-full ios-press"
              :class="kitSwatch === sw.id ? 'ring-2 ring-offset-2 ring-offset-transparent' : ''"
              :style="{ backgroundColor: sw.color }"
              :title="sw.label"
              :aria-label="sw.label"
              :aria-pressed="kitSwatch === sw.id"
              @click="kitSwatch = sw.id"
            />
            <span class="type-meta">{{ kitSwatches.find((s) => s.id === kitSwatch)?.label }}</span>
          </template>
        </div>
      </section>

      <!-- ── Calm shell primitives ───────────────────────────────────── -->
      <section data-kit="calm-primitives">
        <h2 class="type-section">Calm shell primitives</h2>
        <p class="type-body">
          One shape per job: tab line for views, status dot for status, facts
          line for a page's numbers, split button for add/invite, and a header
          with one primary action plus a ⋯ menu.
        </p>
        <div class="mt-3 space-y-5">
          <div>
            <p class="type-micro">AppTabLine</p>
            <AppTabLine v-model="kitTab" :items="kitTabs" label="Members" />
          </div>
          <div class="flex flex-wrap items-center gap-4">
            <p class="type-micro w-full">AppStatusDot</p>
            <AppStatusDot tone="neutral" label="Draft" />
            <AppStatusDot tone="good" label="Paid" />
            <AppStatusDot tone="warn" label="Due soon" />
            <AppStatusDot tone="bad" label="Overdue" />
            <AppStatusDot tone="info" label="Scheduled" />
            <AppStatusDot tone="good" label="Live now" pulse />
          </div>
          <div>
            <p class="type-micro">AppFactsLine</p>
            <AppFactsLine :facts="kitFacts" />
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <p class="type-micro w-full">AppSplitButton</p>
            <AppSplitButton :items="kitSplit" />
            <AppSplitButton :items="kitSplit" size="sm" />
            <AppSplitButton :items="[kitSplit[0]]" />
          </div>
          <div class="rounded-lg border border-[var(--theme-border-subtle,transparent)] p-4">
            <p class="type-micro">PageHeader: primary, more, facts, tabs</p>
            <div class="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 class="type-section">Members</h3>
                <AppFactsLine :facts="kitFacts" />
              </div>
              <div class="flex items-center gap-2">
                <AppHeaderMore :items="kitMore" all-widths />
                <AppSplitButton :items="kitSplit" />
              </div>
            </div>
            <AppTabLine v-model="kitTab" class="mt-3" :items="kitTabs" label="Members views" />
          </div>
        </div>
      </section>

      <!-- ── Materials ───────────────────────────────────────────────── -->
      <section data-kit="materials">
        <h2 class="type-section">Materials</h2>
        <p class="type-body">
          One glass in three thicknesses, neutral by default: clear carries glyphs
          only, regular carries glyphs and primary text, thick carries every line of
          text. Solid is every content card. Shown in light and dark over the same ground.
        </p>
        <div class="grid gap-4 sm:grid-cols-2 mt-3">
          <div
            v-for="mode in ['light', 'dark']"
            :key="mode"
            :class="mode === 'dark' ? 'dark' : ''"
            :data-kit="`materials-${mode}`"
            class="rounded-2xl p-4 grid grid-cols-2 gap-3"
            style="background: linear-gradient(135deg, var(--theme-bg), var(--theme-bg-elevated) 60%, var(--theme-bg));"
          >
            <div
              v-for="m in ['lg lg--clear', 'lg', 'lg--thick', 'ios-card']"
              :key="m"
              :class="m === 'lg--thick' ? 'lg lg--thick' : m"
              :data-material="m"
              class="p-3 text-sm"
              style="border-radius: var(--r-3); color: var(--theme-text-primary);"
            >
              {{ m }}
            </div>
          </div>
        </div>
      </section>

      <!-- ── Type ─────────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Type</h2>
        <p class="type-body">
          Seven roles. Actions are Title Case, meta-labels are UPPERCASE, prose is
          sentence case.
        </p>
        <div class="ios-card p-5 mt-3 space-y-3">
          <div v-for="t in typeLadder" :key="t.name" class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span :class="[t.cls]">The quick brown fox</span>
            <code class="type-micro">{{ t.name }}</code>
            <span class="type-meta">{{ t.note }}</span>
          </div>
        </div>
      </section>

      <!-- ── Buttons ──────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Buttons</h2>
        <p class="type-body">Capsules by default. One primary action per view.</p>
        <div class="ios-card p-5 mt-3 space-y-4">
          <div class="flex flex-wrap items-center gap-2">
            <AppButton>Primary</AppButton>
            <AppButton variant="secondary">Secondary</AppButton>
            <AppButton variant="outline">Outline</AppButton>
            <AppButton variant="ghost">Ghost</AppButton>
            <AppButton variant="destructive">Delete</AppButton>
            <AppButton variant="link">Link</AppButton>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <AppButton size="sm">Small</AppButton>
            <AppButton>Default</AppButton>
            <AppButton size="lg">Large</AppButton>
            <AppButton size="icon" aria-label="Add"><Icon name="lucide:plus" /></AppButton>
            <AppButton size="icon-sm" variant="outline" aria-label="Edit"><Icon name="lucide:pencil" /></AppButton>
            <AppButton disabled>Disabled</AppButton>
          </div>
          <!-- T3 / T4 — docs/button-type-case-system.md. -->
          <div class="flex flex-wrap items-center gap-2" data-kit="action-buttons">
            <ActionButton icon="lucide:plus">Add Unit</ActionButton>
            <ActionButton icon="lucide:reply" variant="primary">Reply</ActionButton>
            <ActionButton icon="lucide:trash-2" variant="destructive">Remove</ActionButton>
            <ActionButton icon="lucide:filter" size="md" :pressed="overdueOnly" @click="overdueOnly = !overdueOnly">
              Overdue Only
            </ActionButton>
            <ActionButton icon="lucide:settings" circle title="Settings" />
            <span class="type-meta">T4:</span>
            <ActionButton icon="lucide:x" size="xs" title="Dismiss" />
            <ActionButton icon="lucide:pencil" size="xs" variant="primary" title="Edit" />
            <ActionButton icon="lucide:trash-2" size="xs" variant="destructive" title="Delete" />
          </div>
          <div class="flex flex-wrap items-center gap-2" data-kit="badges">
            <AppBadge>Active</AppBadge>
            <AppBadge variant="secondary">Draft</AppBadge>
            <AppBadge variant="outline">Suggested by AI</AppBadge>
            <AppBadge variant="destructive">Bounced</AppBadge>
          </div>
        </div>
      </section>

      <!-- ── Shapes ───────────────────────────────────────────────────── -->
      <section data-kit="shapes">
        <h2 class="type-section">Shapes</h2>
        <p class="type-body">
          A labelled button is a capsule, an icon-only button a circle, at every
          tier and size. Call sites add no radius of their own. The header's Dark
          button shows them on the dark ground.
        </p>
        <div class="ios-card p-5 mt-3 space-y-3">
          <div v-for="v in kitShapeVariants" :key="v.variant" class="flex flex-wrap items-center gap-2">
            <p class="type-meta w-full">{{ v.label }}</p>
            <AppButton v-for="s in kitShapeSizes" :key="s.size" :variant="v.variant" :size="s.size">
              {{ s.label }}
            </AppButton>
            <AppButton
              v-for="s in kitIconSizes"
              :key="s"
              :variant="v.variant"
              :size="s"
              :aria-label="`Add (${s})`"
            >
              <Icon name="lucide:plus" />
            </AppButton>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <p class="type-meta w-full">Split button and ⋯</p>
            <AppSplitButton :items="kitSplit" />
            <AppSplitButton :items="kitSplit" size="sm" />
            <AppHeaderMore :items="kitMore" all-widths />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <p class="type-meta w-full">ActionButton</p>
            <ActionButton icon="lucide:plus">Small</ActionButton>
            <ActionButton icon="lucide:plus" size="md">Medium</ActionButton>
            <ActionButton icon="lucide:settings" circle title="Settings" />
            <ActionButton icon="lucide:x" size="xs" title="Dismiss" />
          </div>
        </div>
      </section>

      <!-- ── Overlays ─────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Overlays</h2>
        <p class="type-body">
          Every overlay is the strong glass. Popovers and menus are floating
          chrome (an opaque elevation step); dialogs and sheets sit over the
          accent-tinted frosted scrim. Confirmations go through
          <code>useConfirm()</code>, never <code>window.confirm()</code>.
        </p>
        <div class="ios-card p-5 mt-3 flex flex-wrap items-center gap-2" data-kit="overlays">
          <!-- allow-form-dialog: the kit's demo of the Dialog primitive itself -->
          <Dialog>
            <DialogTrigger as-child>
              <AppButton variant="outline" data-kit-open="dialog">Dialog</AppButton>
            </DialogTrigger>
            <AppDialogContent>
              <DialogHeader>
                <DialogTitle>Rename unit</DialogTitle>
                <DialogDescription>Residents see the new name everywhere.</DialogDescription>
              </DialogHeader>
              <AppInput placeholder="Unit 4B" />
              <DialogFooter>
                <DialogClose as-child>
                  <AppButton variant="outline">Cancel</AppButton>
                </DialogClose>
                <AppButton>Save</AppButton>
              </DialogFooter>
            </AppDialogContent>
          </Dialog>

          <Sheet>
            <SheetTrigger as-child>
              <AppButton variant="outline" data-kit-open="sheet">Sheet</AppButton>
            </SheetTrigger>
            <AppSheetContent>
              <AppSheetHeader>
                <AppSheetTitle>Filters</AppSheetTitle>
                <SheetDescription>Narrow the member list.</SheetDescription>
              </AppSheetHeader>
            </AppSheetContent>
          </Sheet>

          <Popover>
            <PopoverTrigger as-child>
              <AppButton variant="outline" data-kit-open="popover">Popover</AppButton>
            </PopoverTrigger>
            <AppPopoverContent class="w-64">
              <p class="type-card">Unit 4B</p>
              <p class="helper-text">Two owners, one vehicle on file.</p>
            </AppPopoverContent>
          </Popover>

          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <AppButton variant="outline" data-kit-open="dropdown">Menu</AppButton>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent>
              <DropdownMenuLabel>Unit 4B</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>Edit</DropdownMenuItem>
              <DropdownMenuItem>Archive</DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-kit-open="submenu">Move to</DropdownMenuSubTrigger>
                <AppDropdownMenuSubContent>
                  <DropdownMenuItem>Building A</DropdownMenuItem>
                  <DropdownMenuItem>Building B</DropdownMenuItem>
                </AppDropdownMenuSubContent>
              </DropdownMenuSub>
            </AppDropdownMenuContent>
          </DropdownMenu>

          <TooltipProvider :delay-duration="0">
            <Tooltip>
              <TooltipTrigger as-child>
                <AppButton variant="outline" data-kit-open="tooltip">Tooltip</AppButton>
              </TooltipTrigger>
              <AppTooltipContent>Shown on hover and on focus</AppTooltipContent>
            </Tooltip>
          </TooltipProvider>

          <Select v-model="kitSelect">
            <AppSelectTrigger class="w-36" data-kit-open="select">
              <SelectValue placeholder="Type" />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="owner">Owner</SelectItem>
              <SelectItem value="tenant">Tenant</SelectItem>
            </AppSelectContent>
          </Select>

          <AppButton variant="destructive" data-kit-open="confirm" @click="askDelete">Delete Unit…</AppButton>
          <span v-if="confirmResult" class="type-meta" data-kit="confirm-result">{{ confirmResult }}</span>
        </div>
      </section>

      <!-- ── Spotlight ────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Spotlight</h2>
        <p class="type-body">
          ⌘K / Ctrl-K anywhere in the workspace. Destinations are instant; records
          come from <code>/api/search</code>, scoped to the organization and to
          what your role may see. Here it searches the sample members below.
        </p>
        <div class="mt-3">
          <AppButton variant="outline" data-kit-open="spotlight" @click="spotlight.open()">
            <Icon name="lucide:search" />
            Search
          </AppButton>
        </div>
      </section>

      <!-- ── Navigation ───────────────────────────────────────────────── -->
      <section data-kit="nav-system">
        <h2 class="type-section">Navigation</h2>
        <p class="type-body">
          One shell for every workspace page. The dock carries the apps at every
          width; below md it keeps four (the open app always among them) and an
          Apps chip, which opens the rest and the create verbs in a card as wide
          as the dock. The header is the community switcher, its name, and
          + New, Search and the avatar: notifications, messages and the
          assistant live in the avatar's menu, under one badge. Channels runs
          inside the shell as an immersive page (full height, no footer,
          navigation kept).
        </p>

        <div class="mt-4 grid gap-6 md:grid-cols-2">
          <div>
            <p class="type-micro">The shell</p>
            <p class="helper-text mb-3">
              From 1024px, a rail of apps and the open app's pages as a sticky strip.
              Below that, a tab bar with More, and the page list as a sheet.
              Resize this page to see both on a workspace page.
            </p>
          </div>

          <div>
            <p class="type-micro">Create — the "+ New" pill and Spotlight</p>
            <p class="helper-text mb-3">
              Declared once (<code>core/shared/create-verbs.ts</code>) and gated
              there: admins of the org being viewed, module on. Each opens the
              page's own form via <code>?new=</code>.
            </p>
            <!-- allow-glass-chrome: the kit draws the "+ New" menu as it appears -->
            <ul class="lg lg--thick rounded-2xl p-2 grid grid-cols-2 gap-0.5" data-kit="create-verbs">
              <li v-for="v in kitVerbs" :key="v.id" class="flex items-center gap-2.5 rounded-lg px-2.5 py-2">
                <Icon :name="v.icon" class="size-4 text-muted-foreground" />
                <span class="text-sm">{{ v.label }}</span>
              </li>
            </ul>
          </div>
        </div>

        <div class="mt-6">
          <p class="type-micro">Page title</p>
          <p class="helper-text mb-3">
            Pages register their title with <code>&lt;AppPageHeader&gt;</code>; the
            shell's outlet renders it above the page and keeps it across
            navigation. Scrolled under the bar, the bar's centre carries it and
            the bar earns its hairline. Here, with no shell, it renders inline:
          </p>
          <!-- allow-page-eyebrow: a specimen of the header, not a page -->
          <AppPageHeader eyebrow="Records" title="Meetings" description="Agendas, minutes, RSVPs, and votes." />
        </div>

        <div class="mt-2">
          <p class="type-micro">Page motion</p>
          <ul class="helper-text list-disc list-inside space-y-1">
            <li><strong>Across apps</strong> — a full slide in section order (<code>page-forward</code> / <code>page-back</code>).</li>
            <li><strong>Across a section's pages</strong> — a short slide in list order (<code>floor-forward</code> / <code>floor-back</code>).</li>
            <li><strong>Into a record and back</strong> — the navigation-stack push and pop.</li>
            <li><strong>Same page</strong> — a quick fade. Reduced motion: all instant.</li>
          </ul>
        </div>
      </section>

      <!-- ── Segmented control ────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Segmented control</h2>
        <p class="type-body">
          The one way to switch between sibling views. Arrow keys move and select;
          the thumb slides on the house spring.
        </p>
        <div class="ios-card p-5 mt-3 space-y-4">
          <AppSegmentedControl v-model="segment" :items="segmentItems" label="Sections" />
          <AppSegmentedControl v-model="filterSegment" :items="filterItems" size="sm" label="Filter" />
          <AppSegmentedControl v-model="filterSegment" :items="filterItems" fill label="Filter (fill)" />
          <p class="type-meta">Selected: {{ segment }} / {{ filterSegment }}</p>
        </div>
      </section>

      <section data-kit="page-blocks">
        <h2 class="type-section">Page blocks</h2>
        <p class="type-body">A community's pages in its site theme.</p>
        <PageBlocksKit class="mt-3" />
      </section>

      <!-- ── Motion kit A ─────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Motion</h2>
        <p class="type-body">
          Numbers roll, lists arrive in turn, the segmented thumb stretches into
          place, and a drill-down pushes. Each is a no-op under reduced motion.
        </p>
        <div class="ios-card p-5 mt-3 space-y-5">
          <div class="flex flex-wrap items-center gap-3">
            <p class="text-3xl font-semibold" data-kit="count-up">
              <AppCountUp :value="countValue" prefix="$" />
            </p>
            <AppButton variant="outline" size="sm" @click="countValue = Math.round(500 + Math.random() * 9000)">
              Change value
            </AppButton>
          </div>
          <div class="space-y-2">
            <AppButton variant="outline" size="sm" @click="revealKey++">Replay reveal</AppButton>
            <AppReveal :key="revealKey" class="grid grid-cols-2 sm:grid-cols-4 gap-3" data-kit="reveal">
              <div v-for="n in 8" :key="n" class="ios-card p-3 type-meta">Item {{ n }}</div>
            </AppReveal>
          </div>
          <p class="type-meta">
            Liquid thumb: use the segmented controls above. Push and pop: open a
            record from any index and go back.
          </p>
        </div>
      </section>

      <!-- ── Motion kit B ─────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Motion: sheets, swipes, titles</h2>
        <p class="type-body">
          A tile grows into its panel, a sheet drags down to dismiss (or Escape),
          a row swipes on touch, and a large title collapses into the bar.
        </p>
        <div class="ios-card p-5 mt-3 space-y-5">
          <div class="space-y-2" data-kit="shared-element">
            <!-- allow-raw-button: a tile standing in for a list row -->
            <button ref="sharedTile" type="button" class="ios-card p-3 type-meta" @click="openShared">
              Tile: open into panel
            </button>
            <div v-if="sharedOpen" ref="sharedPanel" class="ios-card p-5 space-y-2" data-kit="shared-panel">
              <p class="type-body">The panel the tile grew into.</p>
              <AppButton variant="outline" size="sm" @click="closeShared">Close</AppButton>
            </div>
          </div>
          <div>
            <AppButton variant="outline" size="sm" data-kit="sheet-open" @click="kitSheetOpen = true">Open sheet</AppButton>
            <AppBottomSheet v-model:open="kitSheetOpen" title="Drag me down">
              <p class="type-body">Pull the grabber down, or press Escape.</p>
            </AppBottomSheet>
          </div>
          <div class="space-y-2" data-kit="swipe-row">
            <AppSwipeList class="ios-card overflow-hidden divide-y">
              <AppSwipeRow as="li" label="Pool hours change" :leading="[swipeDemoActions.read]" :trailing="[swipeDemoActions.hide]">
                <p class="px-4 py-3 type-body">Pool hours change</p>
              </AppSwipeRow>
              <AppSwipeRow as="li" label="Gate repair" :trailing="[swipeDemoActions.done, swipeDemoActions.assign]">
                <p class="px-4 py-3 type-body">Gate repair</p>
              </AppSwipeRow>
            </AppSwipeList>
            <p class="type-meta t-text-muted" aria-live="polite">{{ swipeLog }}</p>
          </div>
          <div class="ios-card p-3" data-kit="large-title">
            <AppLargeTitle title="Large title" subtitle="Scroll the page: the bar title fades in." />
          </div>
        </div>
      </section>

      <!-- ── Stats ────────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Stat cards</h2>
        <p class="type-body">
          Direction and goodness are separate: dues going up is an increase and
          bad news.
        </p>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-3">
          <AppStatCard
            v-for="s in stats"
            :key="s.label"
            v-bind="s"
            :loading="demoLoading"
            class="stagger-item"
          />
        </div>
      </section>

      <!-- ── Card patterns ───────────────────────────────────────────── -->
      <section data-kit="card-patterns">
        <h2 class="type-section">Card patterns</h2>
        <p class="type-body">
          Four patterns replace hand-made cards: a Record tile for a thing you open, a
          Grouped list for many of one kind, a Summary strip for a page's figures, and
          the Callout for one thing that needs attention. Solid, with the glass finish.
        </p>
        <label class="type-meta mt-3 flex items-center gap-2">
          <input v-model="kitPatternsEmpty" type="checkbox" /> Show the empty states
        </label>

        <h3 class="type-card mt-4">Record tile</h3>
        <p class="type-meta">The whole tile opens; Edit and Delete sit in the ⋯ menu.</p>
        <div v-if="!kitPatternsEmpty" class="grid grid-cols-2 md:grid-cols-4 gap-4 mt-2">
          <AppRecordTile v-for="t in kitTiles" :key="t.title" v-bind="t">
            <template #menu>
              <DropdownMenuItem>Edit</DropdownMenuItem>
              <DropdownMenuItem class="text-destructive">Delete</DropdownMenuItem>
            </template>
          </AppRecordTile>
        </div>
        <div v-else class="ios-card mt-2">
          <AppEmptyState size="sm" icon="lucide:door-closed" title="No units yet" description="Add a unit and it appears here as a tile." />
        </div>

        <h3 class="type-card mt-6">Grouped list</h3>
        <p class="type-meta">One surface; rows divided by hairlines.</p>
        <AppGroupedList
          class="mt-2"
          :empty="kitPatternsEmpty"
          empty-title="No vendors yet"
          empty-description="Add a vendor and it is listed here."
        >
          <template v-if="!kitPatternsEmpty">
            <AppGroupedRow title="Bayline Electric" meta="Electrical · 3 jobs" to="#" status="ok" status-label="Active" />
            <AppGroupedRow title="Northside Plumbing" meta="Plumbing · 1 job" to="#" status="warn" status-label="Insurance expiring" trailing="$420" />
            <AppGroupedRow title="Clearview Windows" meta="Glazing" to="#" status="neutral" status-label="Inactive" />
          </template>
        </AppGroupedList>

        <h3 class="type-card mt-6">Summary strip</h3>
        <p class="type-meta">One surface; at most 96 px tall; scrolls sideways when narrow.</p>
        <AppSummaryStrip class="mt-2" :items="kitPatternsEmpty ? [] : kitStrip" />

        <h3 class="type-card mt-6">Callout</h3>
        <p class="type-meta">The existing attention treatment: <code>card-attention</code> on a solid card.</p>
        <div class="ios-card card-attention mt-2 flex items-center gap-3 p-4">
          <Icon name="lucide:triangle-alert" class="size-5 shrink-0" />
          <p class="type-card">2 units are past due</p>
        </div>
      </section>

      <!-- ── Data table ───────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Data table</h2>
        <p class="type-body">
          Sortable headers, keyboard-reachable rows, and a built-in empty state.
          Collapses to labelled cards on phones. `row-class` tints a whole row
          when its state — not one of its cells — is what matters.
        </p>
        <div class="ios-card p-5 mt-3">
          <AppDataTable
            :columns="columns"
            :rows="showEmpty ? [] : members"
            :row-class="memberRowClass"
            :loading="demoLoading"
            empty-title="No members yet"
            empty-description="Invite the first owner to get started."
            empty-icon="lucide:users"
            @row-click="() => (sheetOpen = true)"
          >
            <template #toolbar>
              <AppButton size="sm" variant="outline" @click="showEmpty = !showEmpty">
                {{ showEmpty ? "Show rows" : "Show empty state" }}
              </AppButton>
            </template>
            <template #cell-balance="{ value }">
              <span :class="value < 0 ? 'text-destructive' : ''">
                {{ value < 0 ? `-$${Math.abs(value as number)}` : `$${value}` }}
              </span>
            </template>
          </AppDataTable>
        </div>
      </section>

      <!-- ── Resource index ───────────────────────────────────────────── -->
      <section data-kit="resource-index">
        <h2 class="type-section">Resource index</h2>
        <p class="type-body">
          The index of plan §2.3, by construction: count, search, the one
          segmented status filter, any further filter as a select, the rows,
          and an empty state that offers the create action. Rows open the
          resource's panel. Admin phone foundations (wave 5): `bulkActions`
          add checkboxes at the desk and, on a phone, Select (header ⋯ or hold
          a row) with `AppSelectionBar`; Message is outward, so it confirms
          with the count. On a phone the filters and sort open in
          `AppFilterSheet` with removable chips, and `phone` draws each row as
          name and balance over unit and type, three at a time with Show more.
        </p>
        <div class="mt-3 space-y-3">
          <AppButton size="sm" variant="outline" @click="toggleKitResourceEmpty">
            {{ kitResourceEmpty ? "Show Rows" : "Show Empty State" }}
          </AppButton>
          <AppResourceIndex
            :resource="kitResource"
            :columns="columns"
            :noun="{ one: 'member', other: 'members' }"
            :row-class="memberRowClass"
            can-create
            create-label="New Member"
            search-placeholder="Search name or unit"
            empty-description="Invite the first owner to get started."
            empty-icon="lucide:users"
            :bulk-actions="kitBulkActions"
            :phone="{ primary: 'name', trailing: 'balance', meta: ['unit', 'type'] }"
            :phone-page-size="3"
            :filter-labels="{ balance: (v: string) => (v === 'owing' ? 'Owing' : 'Settled') }"
            @create="sheetOpen = true"
            @open="sheetOpen = true"
          >
            <template #filters>
              <Select v-model="kitResource.filters.balance">
                <AppSelectTrigger class="w-36 rounded-full" aria-label="Balance">
                  <SelectValue />
                </AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem value="any">Any balance</SelectItem>
                  <SelectItem value="owing">Owing</SelectItem>
                  <SelectItem value="settled">Settled</SelectItem>
                </AppSelectContent>
              </Select>
            </template>
            <template #cell-balance="{ value }">
              <span :class="value < 0 ? 'text-destructive' : ''">
                {{ value < 0 ? `-$${Math.abs(value as number)}` : `$${value}` }}
              </span>
            </template>
          </AppResourceIndex>
        </div>
      </section>

      <!-- ── Record on a phone (W5.4) ─────────────────────────────────── -->
      <section data-kit="record-phone">
        <h2 class="type-section">Record on a phone</h2>
        <p class="type-body">
          A record's one verb (`verb` on `AppSlideOverShell`) leads its header at
          the desk and pins above the tab bar on a phone as `AppRecordVerbBar`,
          with its ⋯. People get `AppContactActions`: Call, Text and Email, each
          named for the person, and only the ones there is something to reach.
        </p>
        <div class="mt-3 ios-card p-4 space-y-3">
          <p class="type-card">Dana Whitfield · 4B</p>
          <AppContactActions name="Dana Whitfield" phone="(305) 555-0100" email="dana@example.test" />
          <AppContactActions name="Marcus Lee" email="marcus@example.test" />
          <p class="type-meta md:block hidden">The pinned bar shows below 768 px.</p>
          <AppRecordVerbBar
            :verb="{ label: 'Record Payment', icon: 'lucide:check', onSelect: () => toast.success('Would open Record a payment') }"
            :more="[{ label: 'Edit Charge', icon: 'lucide:pencil', onSelect: () => toast('Would open Edit') }]"
          />
        </div>
      </section>

      <!-- ── Grouped index ────────────────────────────────────────────── -->
      <section data-kit="grouped-index">
        <h2 class="type-section">Grouped index</h2>
        <p class="type-body">
          `group` (a row's section key) and `groups` (the sections, in order, with
          their labels) put the rows under sticky headers, so an index with a
          natural set of sections, like the responsibilities register, reads by
          section. Scroll: each header holds under the app bar until the next
          one replaces it. Search and sort work inside the sections, and a
          section with no rows left disappears. `stack` draws each record as two
          lines (the primary column, then the rest inline) at every width, for
          rows that carry something long: toggle it above.
        </p>
        <div class="mt-3 space-y-3">
          <AppButton size="sm" variant="outline" @click="kitStacked = !kitStacked">
            {{ kitStacked ? "Show Columns" : "Show Stacked Rows" }}
          </AppButton>
          <AppResourceIndex
            :resource="kitGrouped"
            :columns="kitJobColumns"
            :noun="{ one: 'job', other: 'jobs' }"
            :group="(r) => r.section"
            :groups="kitJobGroups"
            :stack="kitStacked ? kitStack : undefined"
            search-placeholder="Search jobs"
          />
        </div>
      </section>

      <!-- ── Charts ───────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Charts</h2>
        <p class="type-body">
          Every chart sits in an <code>AppChartCard</code>, which owns the three
          states a chart really has — loading, empty, drawn. Colour comes from
          <code>--chart-1…5</code>, declared light and dark, so a chart follows
          the theme without being told. A colour that MEANS something (overdue,
          failed) leaves the categorical ramp for the status tokens instead.
        </p>

        <div class="grid gap-4 lg:grid-cols-2 mt-3">
          <AppChartCard
            title="Email activity"
            hint="Sends and opens over the week"
            icon="lucide:line-chart"
            :loading="demoLoading"
            :height="200"
          >
            <AppChartTrend :data="trendData" :series="trendSeries" area :height="200" />
          </AppChartCard>

          <AppChartCard
            title="Open work by type"
            hint="Stacked — the parts sum to something worth knowing"
            icon="lucide:bar-chart-3"
            :loading="demoLoading"
            :height="200"
          >
            <AppChartBars :data="barData" :series="barSeries" stacked :height="200" />
          </AppChartCard>

          <AppChartCard
            title="Outstanding by age"
            hint="One series, coloured per bar, past-due on the status tokens"
            icon="lucide:hourglass"
            :loading="demoLoading"
            :height="200"
          >
            <AppChartBars
              :data="ageingData"
              :series="ageingSeries"
              :height="200"
              :format="chartCurrency"
              :color-by-row="(row) => String(row.color)"
              hide-legend
            />
          </AppChartCard>

          <AppChartCard
            title="Homes by occupancy"
            hint="Composition, with the whole in the hole"
            icon="lucide:pie-chart"
            :loading="demoLoading"
            :height="200"
          >
            <AppChartDonut
              :series="donutSeries"
              :values="donutValues"
              :height="200"
              center-label="homes"
            />
          </AppChartCard>

          <AppChartCard
            class="lg:col-span-2"
            title="The year in meetings and projects"
            hint="A Gantt strip — a moment gets a dot, a span gets a bar"
            icon="lucide:gantt-chart"
            :loading="demoLoading"
            :height="160"
          >
            <AppChartTimeline :items="timelineItems" :height="160" :row-height="30" />
          </AppChartCard>

          <AppChartCard
            title="Empty is a state"
            hint="Not an accident, and not bare axes"
            icon="lucide:chart-no-axes-column"
            :loading="false"
            empty
            empty-title="No dues history yet"
            empty-hint="Once a charge is paid, the months fill in."
            :height="200"
          />
        </div>
      </section>

      <!-- ── Marks ────────────────────────────────────────────────────── -->
      <section data-kit="marks">
        <h2 class="type-section">Marks</h2>
        <p class="type-body">
          Small figures that sit beside a number or inside a row. Each draws in
          once, reads <code>--chart-1</code> or the status tokens, and has an
          empty state of its own.
        </p>
        <div class="grid gap-4 lg:grid-cols-2 mt-3">
          <div class="ios-card p-5 space-y-4" data-mark="sparkline">
            <h3 class="type-card">Sparkline</h3>
            <div class="flex flex-wrap items-center gap-4">
              <AppChartSparkline :values="marksSpark" label="Dues, last 12 months" />
              <AppChartSparkline :values="[]" label="No dues history" />
            </div>
          </div>

          <div class="ios-card p-5 space-y-4" data-mark="ring">
            <h3 class="type-card">Ring</h3>
            <div class="flex flex-wrap items-center gap-6">
              <AppChartRing :value="82" label="Dues collected" />
              <AppChartRing :value="null" label="Inspections" />
            </div>
          </div>

          <div class="ios-card p-5 space-y-4" data-mark="meter">
            <h3 class="type-card">Meter</h3>
            <AppChartMeter :value="6200" :limit="10000" label="Reserve fund" :format="chartCurrency" />
            <AppChartMeter :value="9100" :limit="10000" label="Pool hours" />
            <AppChartMeter :value="11400" :limit="10000" label="Budget" :format="chartCurrency" />
            <AppChartMeter :value="null" :limit="10000" label="Water use" />
          </div>

          <div class="ios-card p-5 space-y-4" data-mark="status-track">
            <h3 class="type-card">Status track</h3>
            <AppChartStatusTrack :steps="marksTrackSteps" current="review" />
            <AppChartStatusTrack :steps="marksTrackSteps" :current="null" />
            <AppChartStatusTrack :steps="[]" :current="null" />
          </div>

          <div class="ios-card p-5 space-y-4 lg:col-span-2" data-mark="heatstrip">
            <h3 class="type-card">Heatstrip</h3>
            <AppChartHeatstrip :year="2026" :values="marksHeat" />
            <AppChartHeatstrip :year="2019" :values="{}" />
          </div>
        </div>
      </section>

      <!-- ── Empty states ─────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Empty states</h2>
        <div class="grid md:grid-cols-2 gap-4 mt-3">
          <div class="ios-card">
            <AppEmptyState
              title="No documents yet"
              description="Published documents appear here for every resident."
              icon="lucide:file-text"
            >
              <AppButton size="sm">Upload a document</AppButton>
            </AppEmptyState>
          </div>
          <div class="ios-card">
            <AppEmptyState
              variant="search"
              title="No matches"
              description="Try a different search or clear your filters."
            >
              <AppButton size="sm" variant="outline">Clear filters</AppButton>
            </AppEmptyState>
          </div>
        </div>

        <!-- The teaching form: a first-run screen gets the 1-2-3 and a CTA that
             does the thing, instead of a dead end. -->
        <div class="ios-card mt-4" data-kit="empty-teaching">
          <AppEmptyState
            icon="lucide:door-closed"
            title="Add your community's units"
            description="Units are what dues, requests and residents hang off."
            :steps="['Add each unit, or import a spreadsheet', 'Link owners and tenants to their units', 'Invite residents to sign in']"
            footnote="You can rename and renumber units later."
          >
            <template #actions>
              <AppButton size="sm">Add Unit</AppButton>
              <AppButton size="sm" variant="outline">Import CSV</AppButton>
            </template>
          </AppEmptyState>
        </div>

        <!-- `compact` is for an empty state nested INSIDE a card or a table
             body, where the full-size version would tower over its container. -->
        <div class="ios-card mt-4">
          <div class="px-4 pt-4">
            <h3 class="type-card">Top documents</h3>
          </div>
          <AppEmptyState
            compact
            icon="lucide:download"
            title="No downloads yet"
            description="Documents residents open get counted here."
          />
        </div>
      </section>

      <!-- ── Forms ────────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Forms</h2>
        <div class="ios-card p-5 mt-3 grid md:grid-cols-2 gap-5">
          <div class="space-y-3">
            <div>
              <Label class="type-label">Email</Label>
              <AppInput class="glass-field mt-1" placeholder="you@example.com" />
            </div>
            <div>
              <Label class="type-label">Note</Label>
              <AppTextarea class="glass-field mt-1" placeholder="Anything the board should know" />
            </div>
          </div>
          <div class="space-y-4">
            <div class="flex items-center justify-between gap-4">
              <div>
                <p class="type-card">Email notifications</p>
                <p class="type-meta">Send a digest every morning.</p>
              </div>
              <AppSwitch v-model="switchOn" />
            </div>
            <div class="flex items-center justify-between gap-4">
              <div>
                <p class="type-card">Progress</p>
                <p class="type-meta">Storage used this month.</p>
              </div>
            </div>
            <Progress :model-value="62" />
          </div>
        </div>

        <!-- Two edges, not three: the card is the container, the field is the
             second edge, and each group between them is a flat .form-section. -->
        <div class="ios-card p-5 mt-4" data-kit="form-sections">
          <section class="form-section">
            <h3 class="form-section__title type-card">Schedule</h3>
            <p class="form-section__hint">DateInput keeps the raw input's v-model string.</p>
            <div class="grid md:grid-cols-2 gap-4">
              <div>
                <Label class="type-label" for="kit-due">Due date</Label>
                <DateInput id="kit-due" v-model="dueDate" class="mt-1" data-kit="date-input" />
                <p class="helper-text mt-1">v-model: <code>{{ dueDate || '""' }}</code></p>
              </div>
              <div>
                <Label class="type-label" for="kit-meeting">Meeting starts</Label>
                <DateTimeInput id="kit-meeting" v-model="meetingAt" class="mt-1" data-kit="datetime-input" />
                <p class="helper-text mt-1">v-model: <code>{{ meetingAt || '""' }}</code></p>
              </div>
            </div>
          </section>
          <section class="form-section">
            <h3 class="form-section__title type-card">Pickers</h3>
            <div class="flex flex-wrap items-center gap-4">
              <AppCombobox
                v-model="comboValue"
                :options="comboOptions"
                placeholder="Assign to…"
                empty-text="No one by that name."
                class="w-64"
                data-kit="combobox"
              />
              <AppToggleGroup v-model="visibleColumns" type="multiple" size="sm" data-kit="toggle-group">
                <AppToggleGroupItem value="unit" aria-label="Unit column">Unit</AppToggleGroupItem>
                <AppToggleGroupItem value="type" aria-label="Type column">Type</AppToggleGroupItem>
                <AppToggleGroupItem value="balance" aria-label="Balance column">Balance</AppToggleGroupItem>
              </AppToggleGroup>
            </div>
          </section>
          <section class="form-section">
            <h3 class="form-section__title type-card">Pagination</h3>
            <AppPagination v-model:page="kitPage" :items-per-page="20" :total="180" :sibling-count="1" show-edges />
          </section>
        </div>
      </section>

      <!-- ── Sheet ────────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Bottom sheet</h2>
        <p class="type-body">
          The create/edit surface. Drag the grabber down to dismiss — past 100px
          or with a flick it goes, otherwise it springs back.
        </p>
        <div class="mt-3">
          <AppButton @click="sheetOpen = true">Open sheet</AppButton>
          <AppButton variant="outline" class="ml-2" @click="sizedSheetOpen = true">Open wide (size="lg")</AppButton>
        </div>
        <p class="helper-text mt-2">
          Below md it is the sheet; at md and up the same component presents as a
          centred dialog, focus-trapped either way.
        </p>
      </section>

      <!-- ── Settings group ───────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Grouped rows</h2>
        <div class="ios-group mt-3">
          <!-- allow-raw-button: a settings row in a grouped list -->
          <button
            v-for="row in settingsRows"
            :key="row.label"
            class="w-full flex items-center gap-3 px-4 py-3 text-left ios-press"
          >
            <span
class="flex items-center justify-center w-8 h-8 rounded-full shrink-0"
              :style="{
                backgroundColor: 'hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l) / 0.12)',
                color: 'hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l))',
              }">
              <Icon :name="row.icon" class="w-4 h-4" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block type-card">{{ row.label }}</span>
              <span class="block type-meta truncate">{{ row.hint }}</span>
            </span>
            <Icon name="lucide:chevron-right" class="w-4 h-4 shrink-0 t-text-muted" />
          </button>
        </div>
      </section>

      <!-- ── Helps with (delegation) ─────────────────────────────────── -->
      <section data-kit="helper-areas">
        <h2 class="type-section">Helps with</h2>
        <p class="type-body">
          What a helper or committee can work on. On a member's sheet and a team page
          (DelegationHelperAreaSwitches); admins only, and every change is in the ledger.
        </p>
        <div class="mt-3 grid gap-3 border-t t-border pt-4">
          <div class="divide-y divide-[var(--theme-border-light)]">
            <div v-for="k in HELPER_AREA_KEYS" :key="k" class="flex items-center justify-between gap-3 py-2.5">
              <div class="grid gap-0.5 pr-4">
                <Label :for="`kit-helper-${k}`" class="text-sm font-medium">{{ HELPER_AREA_COPY[k].label }}</Label>
                <p class="text-xs t-text-muted">{{ HELPER_AREA_COPY[k].desc }}</p>
              </div>
              <AppSwitch :id="`kit-helper-${k}`" v-model="kitHelps[k]" />
            </div>
          </div>
          <p>
            <span class="rounded-full t-bg-subtle px-2 py-0.5 type-micro t-text-secondary">Helps · Projects</span>
          </p>
        </div>
      </section>

      <!-- ── Posting paused (restricted members) ─────────────────────── -->
      <section data-kit="posting-paused">
        <h2 class="type-section">Posting paused</h2>
        <p class="type-body">
          A member whose posting an admin paused (docs/spec-member-restrictions.md). The banner rides every
          page of that community (RestrictionsPostingPausedBanner); each composer, reaction bar and Report
          gives way to one line; the admin sees a chip on the Members list and the Posting section of the
          member's sheet (RestrictionsPostingPause). Static here: the real ones read the member's own pause.
        </p>
        <div class="mt-3 grid gap-3">
          <div class="border-b t-border bg-warning/15 px-4 py-3" role="status">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="flex items-start gap-3">
                <Icon name="i-lucide-message-square-off" class="mt-0.5 size-5 shrink-0 text-warning" />
                <div class="grid gap-0.5">
                  <p class="text-sm font-medium t-text">Posting is paused in 1033 Lenox until December 18, 2026</p>
                  <p class="text-sm t-text-secondary">Please keep the building chat civil. The board will review this in a month.</p>
                  <p class="text-xs t-text-muted">You can still read everything, pay dues, and send requests to the board.</p>
                </div>
              </div>
              <AppButton variant="outline" size="sm">Contact the board</AppButton>
            </div>
          </div>
          <p class="ios-card card-attention p-3 text-sm t-text-muted">
            Your posting is paused here until December 18, 2026. You can still read, pay dues and send requests to the board.
          </p>
          <p>
            <span class="rounded-full bg-warning/15 px-2 py-0.5 type-micro text-warning">Posting paused</span>
          </p>
        </div>
      </section>

      <!-- ── Materials ────────────────────────────────────────────────── -->
      <section>
        <h2 class="type-section">Materials</h2>
        <p class="type-body">
          Glass is the floating layer only: the top bar, the dock, section
          pills, sheets, menus, toasts and floating controls. Tables, cards of
          content and form fields are solid, and glass never sits on glass. A
          card that needs attention takes <code>card-attention</code> — a faint
          warning tint across the card — never a strip down one side.
        </p>
        <div class="grid grid-cols-2 md:grid-cols-3 gap-3 mt-3">
          <div
            v-for="m in materials"
            :key="m.label"
            class="h-20 rounded-2xl grid place-items-center"
            :class="m.cls"
          >
            <code class="type-micro">{{ m.label }}</code>
          </div>
        </div>
      </section>
    </div>

    <AppSpotlight :destinations="kitDestinations" :search-fn="kitSearch" />

    <AppBottomSheet v-model:open="sizedSheetOpen" size="lg" title="Invite members" description="Each person gets an email with a sign-in link.">
      <AppTextarea placeholder="one@example.com, two@example.com" />
      <template #footer>
        <AppButton variant="ghost" @click="sizedSheetOpen = false">Cancel</AppButton>
        <AppButton @click="sizedSheetOpen = false">Send Invites</AppButton>
      </template>
    </AppBottomSheet>

    <AppBottomSheet v-model:open="sheetOpen" title="New announcement" description="Everyone in the community will see this.">
      <!-- A form, so ⌘↩ posts it; the footer's Post joins it with form="…". -->
      <form id="kit-announce" class="space-y-3 pt-1" @submit.prevent="sheetOpen = false">
        <div>
          <Label class="type-label">Subject</Label>
          <AppInput class="glass-field mt-1" placeholder="Pool closed Tuesday" />
        </div>
        <div>
          <Label class="type-label">Message</Label>
          <AppTextarea class="glass-field mt-1" placeholder="Add the details…" />
        </div>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheetOpen = false">Cancel</AppButton>
        <AppButton type="submit" form="kit-announce">Post</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
</style>
