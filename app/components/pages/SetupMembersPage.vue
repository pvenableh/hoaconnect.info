<!--
  Setup › Members: the people, added once.

  Owners from the homes import (Building) are already here. This step adds the
  rest from a pasted list or a spreadsheet: tenants, second owners, anyone the
  import did not carry. Adding is not inviting: nobody gets an email until the
  board chooses to invite them. The list is who is here and whether they have
  been asked; roles, units and portal access are run from Homes › Members.
-->
<script setup lang="ts">
import { ONBOARDING_INVITATION_FIELDS, isOutstandingInvitation } from "#core/shared/members/onboarding";

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();
const { list: listMembers } = useDirectusItems("hoa_members");
const { list: listInvitations } = useDirectusItems("hoa_invitations");
const { list: listUnits } = useDirectusItems("hoa_units");

const frame = ref<{ refresh: () => Promise<void> } | null>(null);

const { data, refresh } = await useAsyncData(
  () => `setup-members-${selectedOrgId.value}`,
  async () => {
    const org = selectedOrgId.value;
    if (!org) return { members: [], invitations: [], units: [] };
    const [members, invitations, units] = await Promise.all([
      listMembers({
        fields: ["id", "first_name", "last_name", "email", "status", "user", "member_type", "units.unit_id.unit_number", "units.end_date"],
        filter: { organization: { _eq: org }, status: { _neq: "archived" } },
        sort: ["last_name", "first_name"],
        limit: -1,
      }) as Promise<any[]>,
      listInvitations({ fields: [...ONBOARDING_INVITATION_FIELDS], filter: { organization: { _eq: org } }, limit: -1 }) as Promise<any[]>,
      listUnits({ fields: ["id", "unit_number"], filter: { organization: { _eq: org }, status: { _eq: "active" } }, sort: ["unit_number"], limit: -1 }) as Promise<any[]>,
    ]);
    return { members: members ?? [], invitations: invitations ?? [], units: units ?? [] };
  },
  { watch: [selectedOrgId], server: false },
);

const members = computed(() => data.value?.members ?? []);
const pending = computed(() => (data.value?.invitations ?? []).filter((i: any) => isOutstandingInvitation(i)));
const pendingEmails = computed(() => pending.value.map((i: any) => i.email as string | null));

const showImport = ref(false);
async function changed() {
  await Promise.all([refresh(), frame.value?.refresh()]);
}

const name = (m: any) => [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "Unnamed";
const unitsOf = (m: any) =>
  ((m.units ?? []) as any[])
    .filter((l) => !l.end_date && l.unit_id?.unit_number)
    .map((l) => l.unit_id.unit_number)
    .join(", ");
const memberMeta = (m: any) =>
  [unitsOf(m) ? `Unit ${unitsOf(m)}` : null, m.member_type === "tenant" ? "Tenant" : m.member_type === "owner" ? "Owner" : null, m.user ? "Signed in" : null]
    .filter(Boolean)
    .join(" · ") || undefined;
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="members"
    title="Members"
    description="Everyone who lives here or owns here. Adding someone doesn't email them: you choose when to invite."
  >
    <div class="settings-cols settings-cols--fill">
      <section class="space-y-2" aria-labelledby="members-ways">
        <h2 id="members-ways" class="type-meta px-4">Add people</h2>
        <AppGroupedList as="ul">
          <li v-if="!phone">
            <AppGroupedRow
              button
              icon="lucide:user-plus"
              title="Add from a list or spreadsheet"
              meta="Names, emails and units. Tenants, second owners, anyone the homes import didn't bring."
              data-testid="members-import"
              @click="showImport = true"
            />
          </li>
          <li>
            <AppGroupedRow icon="lucide:upload" title="Import homes and owners" meta="Owners with their units and the date each one bought: on Building." :to="buildOrgPath('/admin/settings/building')" />
          </li>
        </AppGroupedList>
        <p v-if="phone" class="type-meta px-4">Adding from a list is done on a computer.</p>
      </section>

      <!-- Inviting is the go-live list's "Owners invited", after the launch letter: it
           emails people, so it waits on the Members page until the admin chooses. -->
      <section class="space-y-2" aria-labelledby="members-invite">
        <h2 id="members-invite" class="type-meta px-4">When you're ready</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              icon="lucide:mail"
              title="Invite people to sign in"
              meta="On Members. Usually after the launch letter, so owners hear about it once."
              :to="buildOrgPath('/admin/members?tab=invite')"
              data-testid="members-invite"
            />
          </li>
        </AppGroupedList>
      </section>

      <section class="space-y-2" aria-labelledby="members-here">
        <h2 id="members-here" class="type-meta px-4">
          {{ members.length }} {{ members.length === 1 ? "member" : "members" }}<template v-if="pending.length"> · {{ pending.length }} invited</template>
        </h2>
        <AppGroupedList v-if="!members.length" empty empty-icon="lucide:users" empty-title="Nobody yet" />
        <AppGroupedList v-else as="ul" aria-labelledby="members-here" data-testid="setup-members-list">
          <li v-for="m in members" :key="m.id">
            <AppGroupedRow :title="name(m)" :meta="memberMeta(m)" />
          </li>
        </AppGroupedList>
      </section>
    </div>

    <MembersImportSheet
      v-if="selectedOrgId && !phone"
      v-model:open="showImport"
      :organization-id="selectedOrgId"
      :units="(data?.units || []) as any[]"
      :members="members as any[]"
      :pending-emails="pendingEmails"
      @created="changed"
    />
  </SetupStepFrame>
</template>
