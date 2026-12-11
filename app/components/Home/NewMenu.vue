<!--
  HomeNewMenu — the admin home's one header action, "New ▾"
  (docs/plan-home-hybrid.md (a) "Header action"): Announcement or email,
  Document, Invite member, and Form to sign. A plan without forms shows that
  entry locked with its plan word and opens the plans page instead.

  Each entry is gated by its module (an entry whose module is off is left out).
  The create pages own their forms; this only navigates.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const props = defineProps<{
  /** The plan includes forms to sign: undefined while unknown (the entry waits). */
  formsAllowed?: boolean;
}>();

const { isEnabled } = useModules();
const { navigateToOrg } = useOrgNavigation();

interface Entry {
  id: string;
  label: string;
  icon: string;
  to: string;
  locked?: boolean;
}

const entries = computed<Entry[]>(() => {
  const out: Entry[] = [];
  if (isEnabled("email")) out.push({ id: "announcement", label: "Announcement or email", icon: "lucide:megaphone", to: "/admin/communications/compose" });
  if (isEnabled("documents")) out.push({ id: "document", label: "Document", icon: "lucide:file-up", to: "/admin/documents/upload" });
  if (isEnabled("directory")) out.push({ id: "member", label: "Invite member", icon: "lucide:user-plus", to: "/admin/members?tab=invite" });
  // Forms are created in the admin forms flow once it ships; until then the
  // entry exists only as the upgrade path for a plan that lacks them.
  if (props.formsAllowed === false) out.push({ id: "form", label: "Form to sign", icon: "lucide:file-signature", to: "/settings/subscription", locked: true });
  return out;
});

function go(e: Entry) {
  if (e.to.startsWith("/settings/")) return navigateTo(e.to);
  return navigateToOrg(e.to);
}
</script>

<template>
  <DropdownMenu v-if="entries.length">
    <DropdownMenuTrigger as-child>
      <AppButton size="sm" data-testid="home-new-menu">
        <Icon name="lucide:plus" class="size-4" />
        New
        <Icon name="lucide:chevron-down" class="size-4 opacity-70" />
      </AppButton>
    </DropdownMenuTrigger>
    <AppDropdownMenuContent align="end" class="w-60">
      <DropdownMenuItem v-for="e in entries" :key="e.id" class="cursor-pointer gap-2" :data-new-entry="e.id" @select="go(e)">
        <Icon :name="e.locked ? 'lucide:lock' : e.icon" class="size-4 text-muted-foreground" />
        <span class="flex-1">{{ e.label }}</span>
        <AppBadge v-if="e.locked" variant="secondary">Plus</AppBadge>
      </DropdownMenuItem>
    </AppDropdownMenuContent>
  </DropdownMenu>
</template>
