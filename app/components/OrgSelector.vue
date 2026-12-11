<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const router = useRouter();
const config = useRuntimeConfig();
// Setting up or running, for the org on screen (D3). Before the await below.
const nav = useNavContext();

import { hatLine, managerChip } from "#core/shared/roles/hat-badge";
import { isCurrentBoardTerm, todayUtc } from "#core/shared/roles/role-context";
import { residencyLabel } from "#core/shared/members/residency";
import { SETUP_HUB, navEntry } from "#core/shared/nav/registry";

const { currentOrg, memberships, setOrganization, hasMultipleOrgs, isAdmin } =
  await useSelectedOrg();

// Each membership's hats, from the server (GET /api/user/hats): hats add, and
// the manager hat carries its title. Until they load, the role labels below.
const membershipHats = useMembershipHats();
onMounted(() => void membershipHats.load());
const hatsFor = (m: any) => membershipHats.forOrg(m?.organization?.id);
const roleLine = (m: any): string => {
  const h = hatsFor(m);
  return h ? hatLine(h) : roleLabel(m);
};
const chipFor = (m: any): string | null => {
  const h = hatsFor(m);
  return h ? managerChip(h) : null;
};

// Agency / multi-property billing: surface the user's billing account(s) so a
// property manager can jump to the agency dashboard ("All properties").
const { accounts: billingAccounts, hasBillingAccounts } = useBillingMemberships();

const open = ref(false);

const currentOrgId = computed(() => currentOrg.value?.organization?.id ?? null);
const currentSlug = computed(
  () => currentOrg.value?.organization?.slug ?? null
);

// Other organizations the user belongs to (everything except the active one).
const otherOrgs = computed(() =>
  (memberships.value as any[])?.filter(
    (m) => m?.organization?.id !== currentOrgId.value
  ) ?? []
);

// ── Display helpers ───────────────────────────────────────────────────────
// The badge is round, so a wide logo is cropped in it: the community's square icon first.
const logoUrl = (org: any): string | null => {
  const file = org?.settings?.icon || org?.settings?.logo;
  const fileId = typeof file === "string" ? file : file?.id;
  if (!fileId) return null;
  return assetImageUrl(config.public.directus.url, fileId, "logo");
};

const initials = (name?: string | null) =>
  (name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

// A friendly role label from the data we actually have on each membership
// (role is an id, plus residency from the unit links and board terms).
const adminRoleIds = [
  config.public.directusRoleAppAdmin,
  config.public.directusRoleHoaAdmin,
  config.public.directusRoleAdmin,
].filter(Boolean);

const hasActiveBoardTerm = (m: any): boolean => {
  const terms = m?.board_member_terms;
  if (!Array.isArray(terms)) return false;
  const today = todayUtc();
  return terms.some((t: any) => !!t && isCurrentBoardTerm(t, today));
};

const roleLabel = (m: any): string => {
  const roleId = typeof m?.role === "string" ? m.role : m?.role?.id;
  if (roleId === config.public.directusRolePropertyManager) return "Manager";
  if (adminRoleIds.includes(roleId)) return "Admin";
  if (hasActiveBoardTerm(m)) return "Board";
  const residency = residencyLabel(m);
  return residency === "Tenant" ? "Resident" : (residency ?? "Member");
};

const statusColor = (status: string | null | undefined) => {
  switch (status) {
    case "active":
      return "bg-green-500";
    case "trial":
      return "bg-blue-500";
    case "expired":
      return "bg-red-500";
    case "canceled":
      return "bg-[var(--theme-text-muted)]";
    default:
      return "bg-[var(--theme-text-muted)]";
  }
};

// ── Org-aware management links (built off the *selected* org's slug so they
// work from the main domain, a slug route, or a custom domain alike). ───────
const orgPath = (suffix: string) =>
  currentSlug.value ? `/${currentSlug.value}${suffix}` : suffix;

// Once a community is running, Setup is not in the dock: it is reached from
// here and from Search (plan §3.3, D3). Only for the admin of the community on
// screen: `layout === "admin"` is the running admin's layout, and an admin whose
// community is still setting up has the Setup layout (and Setup in its dock).
// Its label is the registry entry's ("Setup"); the community is named above it.
const setupLink = computed(() => {
  const e = navEntry(SETUP_HUB);
  return currentSlug.value && e && nav.layout.value === "admin" ? { label: e.label, to: orgPath(e.path) } : null;
});

const manageLinks = computed(() => {
  if (!currentSlug.value) return [];
  return [
    {
      label: "Organization settings",
      icon: "i-lucide-settings",
      to: orgPath("/admin/settings/organization"),
      adminOnly: true,
    },
    {
      label: "Landing page & domains",
      icon: "i-lucide-globe",
      to: orgPath("/admin/settings/domains"),
      adminOnly: true,
    },
    {
      label: "People & members",
      icon: "i-lucide-users-round",
      // The section root, which `section-home` bounces to Members. Named here
      // rather than /admin/members so an org with Directory off still gets a
      // live destination instead of a link into a disabled module.
      to: orgPath("/admin/people"),
      adminOnly: true,
    },
    {
      label: "Preview member view",
      icon: "i-lucide-eye",
      // `?as=member` makes the clean root render the resident dashboard so an
      // admin can see exactly what a logged-in member sees. Admin-only.
      to: orgPath("?as=member"),
      adminOnly: true,
    },
    {
      label: "View public site",
      icon: "i-lucide-external-link",
      // `?preview` forces the public landing even for a logged-in user (whose
      // clean root would otherwise render their workspace).
      to: orgPath("?preview"),
      adminOnly: false,
    },
  ].filter((l) => !l.adminOnly || isAdmin.value);
});

// ── Actions ───────────────────────────────────────────────────────────────
const handleSelect = async (orgId: string) => {
  open.value = false;
  if (orgId === currentOrgId.value) return;

  const membership = (memberships.value as any[])?.find(
    (m: any) => m?.organization?.id === orgId
  );
  const newSlug = membership?.organization?.slug;

  await setOrganization(orgId);

  const targetOrg = membership?.organization as any;
  // Host-derived (domain-detector.global) — true only on a tenant's own custom
  // domain, never on the main app host serving a /{slug} route.
  const isCustomDomain = useState<boolean>("isCustomDomain", () => false);

  // If the target org has its OWN verified custom domain, send the browser
  // there — switching into 605 Lincoln Road lands on 605lincolnroad.com, not
  // app.hoaconnect.info/605-lincoln (and never the old tenant's domain).
  if (targetOrg?.custom_domain && targetOrg?.domain_verified) {
    window.location.href = `https://${targetOrg.custom_domain}`;
    return;
  }

  // Otherwise, if we're currently on a custom domain, that domain belongs to a
  // DIFFERENT tenant — an in-app router.push would land us at
  // 605lincolnroad.com/1033-lenox. Leave it for the main app host instead.
  if (isCustomDomain.value && newSlug) {
    window.location.href = `https://${config.public.mainDomain}/${newSlug}`;
    return;
  }

  // Same main host on both sides — fast in-app nav. The slug becomes
  // authoritative on arrival (useSelectedOrg STEP 3.5 / org-slug-sync), so the
  // dock and hero agree.
  if (newSlug) await router.push(`/${newSlug}`);
  else window.location.reload();
};

const goTo = async (to: string) => {
  open.value = false;
  await router.push(to);
};

const goToAgency = async (accountId: string) => {
  open.value = false;
  await router.push(`/billing/${accountId}`);
};
</script>

<template>
  <DropdownMenu v-if="currentOrg" v-model:open="open">
    <!-- Caller-supplied trigger (e.g. the sidebar's brand row) — the dropdown
         logic stays here, only the trigger chrome differs. -->
    <DropdownMenuTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DropdownMenuTrigger>
    <!-- Default trigger: org avatar (logo / initials) with subscription dot. -->
    <DropdownMenuTrigger
      v-else
      class="org-switch app-hit group flex items-center gap-2 rounded-full pl-0.5 pr-2 py-0.5 hover:t-bg-subtle transition-colors focus:outline-none"
      :title="currentOrg?.organization?.name || 'Organization'"
      aria-label="Switch organization"
    >
      <span
        class="org-switch__face relative grid place-items-center w-8 h-8 rounded-full overflow-hidden bg-cyan-500/15 text-[11px] font-semibold text-cyan-700 shrink-0"
      >
        <img
          v-if="logoUrl(currentOrg?.organization)"
          :src="logoUrl(currentOrg?.organization)!"
          :alt="currentOrg?.organization?.name || ''"
          class="w-full h-full object-cover"
        />
        <template v-else>{{
          initials(currentOrg?.organization?.name) || "·"
        }}</template>
        <span
          :class="[
            'absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white',
            statusColor(currentOrg?.organization?.subscription_status),
          ]"
        />
      </span>
      <Icon
        name="i-lucide-chevrons-up-down"
        class="w-3.5 h-3.5 t-text-muted shrink-0"
      />
    </DropdownMenuTrigger>

    <AppDropdownMenuContent align="start" class="w-72">
      <!-- Active org identity -->
      <DropdownMenuLabel class="flex items-center gap-2.5 py-2">
        <span
          class="relative grid place-items-center w-9 h-9 rounded-full overflow-hidden bg-cyan-500/15 text-xs font-semibold text-cyan-700 shrink-0"
        >
          <img
            v-if="logoUrl(currentOrg?.organization)"
            :src="logoUrl(currentOrg?.organization)!"
            :alt="currentOrg?.organization?.name || ''"
            class="w-full h-full object-cover"
          />
          <template v-else>{{
            initials(currentOrg?.organization?.name)
          }}</template>
        </span>
        <span class="flex-1 min-w-0">
          <span class="block font-semibold truncate t-text">{{
            currentOrg?.organization?.name
          }}</span>
          <span class="flex flex-wrap items-center gap-1 text-xs font-normal t-text-muted">
            <span v-if="chipFor(currentOrg)" class="px-1.5 rounded-full font-medium t-bg-accent/20 t-text-accent">{{ chipFor(currentOrg) }}</span>
            <span v-if="roleLine(currentOrg)">{{ roleLine(currentOrg) }}</span>
          </span>
        </span>
      </DropdownMenuLabel>

      <!-- Switch to another org -->
      <template v-if="hasMultipleOrgs">
        <DropdownMenuSeparator />
        <div
          class="px-2 pt-1 pb-0.5 text-[10px] uppercase tracking-wider t-text-muted"
        >
          Switch organization
        </div>
        <DropdownMenuItem
          v-for="m in otherOrgs"
          :key="m.id"
          class="cursor-pointer gap-2.5"
          @click="handleSelect(m.organization.id)"
        >
          <span
            class="relative grid place-items-center w-6 h-6 rounded-full overflow-hidden bg-cyan-500/15 text-[10px] font-semibold text-cyan-700 shrink-0"
          >
            <img
              v-if="logoUrl(m.organization)"
              :src="logoUrl(m.organization)!"
              :alt="m.organization.name"
              class="w-full h-full object-cover"
            />
            <template v-else>{{ initials(m.organization.name) }}</template>
            <span
              :class="[
                'absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-white',
                statusColor(m.organization?.subscription_status),
              ]"
            />
          </span>
          <span class="flex-1 min-w-0">
            <span class="block truncate">{{ m.organization.name }}</span>
            <span class="flex flex-wrap items-center gap-1 text-xs t-text-muted">
              <span v-if="chipFor(m)" class="px-1.5 rounded-full font-medium t-bg-accent/20 t-text-accent">{{ chipFor(m) }}</span>
              <span v-if="roleLine(m)">{{ roleLine(m) }}</span>
            </span>
          </span>
        </DropdownMenuItem>
      </template>

      <!-- Agency: jump to the agency dashboard (all properties) -->
      <template v-if="hasBillingAccounts">
        <DropdownMenuSeparator />
        <div
          class="px-2 pt-1 pb-0.5 text-[10px] uppercase tracking-wider t-text-muted"
        >
          Agency
        </div>
        <DropdownMenuItem
          v-for="acct in billingAccounts"
          :key="acct.id"
          class="cursor-pointer gap-2.5"
          @click="goToAgency(acct.id)"
        >
          <span
            class="grid place-items-center w-6 h-6 rounded-md bg-violet-500/15 text-violet-700 shrink-0"
          >
            <Icon name="i-lucide-layout-grid" class="w-3.5 h-3.5" />
          </span>
          <span class="flex-1 min-w-0">
            <span class="block truncate">{{ acct.name }}</span>
            <span class="block text-xs t-text-muted"
              >All properties · {{ acct.role }}</span
            >
          </span>
          <Icon
            name="i-lucide-arrow-up-right"
            class="w-3.5 h-3.5 t-text-muted shrink-0"
          />
        </DropdownMenuItem>
      </template>

      <!-- Setup, once the community is running: first under the community. -->
      <template v-if="setupLink">
        <DropdownMenuSeparator />
        <DropdownMenuItem class="cursor-pointer" data-org-setup @click="goTo(setupLink.to)">
          <Icon name="i-lucide-settings" class="size-4" />
          <span class="truncate">{{ setupLink.label }}</span>
        </DropdownMenuItem>
      </template>

      <!-- Org management / functions -->
      <template v-if="manageLinks.length">
        <DropdownMenuSeparator />
        <DropdownMenuItem
          v-for="link in manageLinks"
          :key="link.to"
          class="cursor-pointer"
          @click="goTo(link.to)"
        >
          <Icon :name="link.icon" class="size-4" />
          {{ link.label }}
        </DropdownMenuItem>
      </template>

      <!-- Manage all organizations: only for someone with more than one
           (Session 12 fix #17); one community has nothing to manage across. -->
      <template v-if="hasMultipleOrgs">
        <DropdownMenuSeparator />
        <DropdownMenuItem class="cursor-pointer" @click="goTo('/organizations')">
          <Icon name="i-lucide-settings-2" class="size-4" />
          Manage all organizations
        </DropdownMenuItem>
      </template>
    </AppDropdownMenuContent>
  </DropdownMenu>
</template>

<style scoped>
/* Below 1024px the switcher takes the header pills' focus ring (theme.css
   .header-pill:focus-visible): a gap in the bar's ground, then the accent. */
.org-switch:focus-visible {
  box-shadow:
    0 0 0 2px var(--theme-bg-elevated),
    0 0 0 3px var(--theme-accent-primary);
}

/* From 1024px, Earnest's chrome geometry (App/Nav.vue): the switcher's face is
   --chrome-face inside a --chrome-btn tall pill, level with "+", search and
   the avatar. */
@media (min-width: 1024px) {
  .org-switch {
    height: var(--chrome-btn, 34px);
    padding-block: calc((var(--chrome-btn, 34px) - var(--chrome-face, 28px)) / 2);
    padding-left: calc((var(--chrome-btn, 34px) - var(--chrome-face, 28px)) / 2);
  }
  .org-switch__face {
    width: var(--chrome-face, 28px);
    height: var(--chrome-face, 28px);
  }
  .org-switch:focus-visible {
    box-shadow: 0 0 0 2px var(--theme-accent-primary);
  }
}
</style>
