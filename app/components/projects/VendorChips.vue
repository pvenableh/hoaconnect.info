<!--
  VendorChips — who did the work, how to reach them and what each was paid
  (docs/spec-project-story.md §6); show + manage the vendors assigned to a project (M2M with a
  per-assignment role note). Reads the org's hoa_vendors directory for the
  picker; writes through useProjects.setVendors (elevated route). A project
  made of phases lists the phases' vendors too; those are changed on the phase.
-->
<script setup lang="ts">
import type { ProjectRow, ProjectVendor } from "#core/app/composables/useProjects";
import { useProjects } from "#core/app/composables/useProjects";
import { webLink } from "#core/shared/projects/figures";
import { phaseVendors } from "#core/shared/projects/phases";
import { dollars } from "./dollars";
import { NOT_REFERENCE } from "#core/shared/vendors/history";
import { vendorLabel } from "#core/shared/finance/vendors";

const props = defineProps<{
  projectId: string;
  vendors: ProjectVendor[] | null | undefined;
  /** The project's phases, whose vendors are listed with its own. */
  phases?: ProjectRow[] | null;
  canWrite?: boolean;
  /** Paid to each, by vendor id; "" for payments that name none. */
  paid?: ReadonlyMap<string, number> | null;
}>();
const emit = defineEmits<{ (e: "changed"): void }>();

const { setVendors } = useProjects();
const { buildOrgPath } = useOrgNavigation();
const { list: listVendors } = useDirectusItems("hoa_vendors");
const selectedOrgId = useScreenOrgId();

const adding = ref(false);
const saving = useSaving();
const pickVendor = ref("");
const pickRole = ref("");
const directory = ref<{ id: string; name?: string | null; company?: string | null }[]>([]);

const current = computed<ProjectVendor[]>(() => props.vendors || []);

function vendorId(v: ProjectVendor): string {
  return typeof v.hoa_vendors_id === "object" ? v.hoa_vendors_id?.id || "" : v.hoa_vendors_id || "";
}
function vendorName(v: ProjectVendor): string {
  return typeof v.hoa_vendors_id === "object" ? vendorLabel(v.hoa_vendors_id) : "Vendor";
}

const listed = computed(() => [
  ...current.value.map((row) => ({ row, phases: null as string[] | null })),
  ...phaseVendors(current.value, props.phases),
]);
/** The phases it worked on, by name while that stays one line. */
const phaseWords = (names: string[] | null) => (!names ? null : names.length > 2 ? `${names.length} phases` : names.join(", "));
const mostPaid = computed(() => Math.max(0, ...listed.value.map((l) => props.paid?.get(vendorId(l.row)) ?? 0)));
/** Each vendor as its card says it, the one paid most first. */
const cards = computed(() =>
  listed.value
    .map(({ row: v, phases }) => {
      const d = typeof v.hoa_vendors_id === "object" ? v.hoa_vendors_id : null;
      const kind = (d?.category === "other" ? d.category_other : d?.category?.replace(/_/g, " ")) || null;
      const name = vendorName(v);
      return {
        v,
        own: !phases,
        where: phaseWords(phases),
        id: vendorId(v),
        name,
        does: v.role || (kind && kind[0]!.toUpperCase() + kind.slice(1)) || null,
        contact: d?.company && d.name && d.name !== d.company ? d.name : null,
        phone: d?.phone || null,
        email: d?.email || null,
        site: webLink(d?.website),
        paid: props.paid?.get(vendorId(v)) ?? 0,
      };
    })
    .sort((a, b) => b.paid - a.paid || a.name.localeCompare(b.name))
);
const FIRST = 5;
const all = ref(false);
const shownCards = computed(() => (all.value ? cards.value : cards.value.slice(0, FIRST)));
/** Paid, but to nobody on this list: said, so the amounts add up to the cost. */
const unnamed = computed(() => {
  const ours = new Set(listed.value.map((l) => vendorId(l.row)));
  return [...(props.paid ?? [])].reduce((n, [id, amount]) => (ours.has(id) ? n : n + amount), 0);
});

async function loadDirectory() {
  if (directory.value.length || !selectedOrgId.value) return;
  try {
    directory.value = (await listVendors({
      fields: ["id", "name", "company"],
      filter: { organization: { _eq: selectedOrgId.value }, ...NOT_REFERENCE },
      limit: -1,
    })) as any[];
  } catch {
    directory.value = [];
  }
}

const available = computed(() => {
  const assigned = new Set(current.value.map(vendorId));
  return directory.value.filter((d) => !assigned.has(d.id)).sort((a, b) => vendorLabel(a).localeCompare(vendorLabel(b)));
});

function startAdd() {
  adding.value = true;
  loadDirectory();
}

/** Serialize current set + a mutation into the replace payload. */
function payload(extra: { vendor: string; role?: string | null }[] = [], dropId?: string) {
  const base = current.value
    .filter((v) => vendorId(v) !== dropId)
    .map((v) => ({ vendor: vendorId(v), role: v.role ?? null }));
  return [...base, ...extra];
}

async function addVendor() {
  if (!pickVendor.value) return;
  await saving.run("add", async () => {
    await setVendors(props.projectId, payload([{ vendor: pickVendor.value, role: pickRole.value.trim() || null }]));
    pickVendor.value = "";
    pickRole.value = "";
    adding.value = false;
    emit("changed");
  });
}

async function removeVendor(v: ProjectVendor) {
  await saving.run(vendorId(v), async () => {
    await setVendors(props.projectId, payload([], vendorId(v)));
    emit("changed");
  });
}
</script>

<template>
  <div :ref="saving.root">
    <div class="flex items-center justify-between mb-2">
      <h2 class="type-card">Vendors</h2>
      <ActionButton v-if="canWrite && !adding" link variant="primary" class="text-xs" icon="lucide:plus" @click="startAdd">Add</ActionButton>
    </div>

    <div v-if="!listed.length && !adding" class="text-sm t-text-muted">No vendors assigned.</div>

    <ul v-else class="divide-y divide-[var(--theme-border-light)]">
      <li v-for="c in shownCards" :key="c.id" class="py-3 first:pt-1 last:pb-0" data-testid="project-vendor">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium t-text break-words">{{ c.name }}</p>
            <p v-if="c.does || c.contact" class="text-xs t-text-muted">{{ [c.does, c.contact].filter(Boolean).join(" · ") }}</p>
            <p v-if="c.where" class="text-xs t-text-muted">{{ c.where }}</p>
          </div>
          <span v-if="c.paid" class="shrink-0 text-sm tabular-nums t-text">{{ dollars(c.paid) }}<span class="sr-only"> paid</span></span>
          <ActionButton v-if="canWrite && c.own" size="xs" class="-my-0.5" :saving="saving.is(c.id)" :title="`Take ${c.name} off this project`" icon="lucide:x" @click="removeVendor(c.v)" />
        </div>
        <span v-if="c.paid" aria-hidden="true" class="mt-1.5 block h-1.5 overflow-hidden rounded-full t-bg-subtle">
          <span class="block h-full min-w-1 rounded-full bg-[var(--theme-accent-mark)]" :style="{ width: `${(c.paid / mostPaid) * 100}%` }" />
        </span>
        <p v-if="c.phone || c.email || c.site" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <a v-if="c.phone" :href="`tel:${c.phone.replace(/[^\d+]/g, '')}`" class="inline-flex items-center gap-1 t-accent-app hover:underline"><Icon name="lucide:phone" class="size-3.5 shrink-0" aria-hidden="true" />{{ c.phone }}</a>
          <a v-if="c.email" :href="`mailto:${c.email}`" class="inline-flex min-w-0 items-center gap-1 t-accent-app hover:underline"><Icon name="lucide:mail" class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ c.email }}</span></a>
          <a v-if="c.site" :href="c.site" target="_blank" rel="noopener" class="inline-flex items-center gap-1 t-accent-app hover:underline"><Icon name="lucide:globe" class="size-3.5 shrink-0" aria-hidden="true" />Website</a>
        </p>
      </li>
    </ul>
    <AppButton v-if="cards.length > FIRST" variant="ghost" size="sm" class="mt-1" :aria-expanded="all" data-testid="vendors-all" @click="all = !all">
      {{ all ? "Show Less" : `Show All ${cards.length} Vendors` }}
    </AppButton>
    <p v-if="listed.length && unnamed > 0" class="mt-3 text-xs t-text-muted">{{ dollars(unnamed) }} was paid to someone not listed here.</p>

    <!-- Add picker -->
    <div v-if="adding" class="mt-3 flex flex-wrap items-center gap-2">
      <select v-model="pickVendor" class="t-input rounded-lg px-2.5 py-1.5 text-sm">
        <option value="">Select vendor…</option>
        <option v-for="d in available" :key="d.id" :value="d.id">{{ vendorLabel(d) }}</option>
      </select>
      <input v-model="pickRole" type="text" placeholder="Role (optional)" class="t-input rounded-lg px-2.5 py-1.5 text-sm" />
      <AppButton size="sm" :saving="saving.is('add')" :disabled="!pickVendor" @click="addVendor">Add</AppButton>
      <AppButton size="sm" variant="ghost" @click="adding = false">Cancel</AppButton>
      <NuxtLink
        v-if="!available.length && directory.length === 0"
        :to="buildOrgPath('/vendors')"
        class="text-xs t-text-accent"
      >Manage vendor directory →</NuxtLink>
    </div>
  </div>
</template>
