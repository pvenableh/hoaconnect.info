<script setup lang="ts">
/**
 * Board › Roster (docs/plan-community-simple.md §2.4). An admin of the community edits it here (add a
 * seat, change office, end a term); everyone else reads the published roster. The /api/org/board-terms
 * routes are admin only (spec §7 point 6), so the editor is never offered to a seat.
 * The old `/board` page's body, unchanged; the hub passes the tab strip in the `tabs` slot.
 */
import { formatPhone } from "#core/shared/phone/numbers";

const route = useRoute();
const slug = computed(() => route.params.slug as string);
const { isAdminOfCurrentDomain } = useCurrentDomainAccess();

interface BoardPageOrganization {
  name: string;
  /** E.164, present only while the community's phone line is on and shown on the site. */
  phone_line_number?: string | null;
}

interface BoardMemberTerm {
  id: string;
  title: string | null;
  term_start: string | null;
  term_end: string | null;
  icon: string | null;
  message: string | null;
  hoa_member: { id: string; first_name: string | null; last_name: string | null; email: string | null } | null;
}

const { data: organization } = await useAsyncData(`organization-${slug.value}`, () =>
  $fetch<BoardPageOrganization>(`/api/hoa/find?slug=${slug.value}`),
);

const { data: boardData, pending } = await useAsyncData(`board-members-${slug.value}`, () =>
  $fetch<{ organizationId: string; boardMembers: BoardMemberTerm[] }>(`/api/hoa/board-members?slug=${slug.value}`),
);

// The org this page is for, from the slug: an admin of this domain edits it.
const editOrgId = computed(() => (isAdminOfCurrentDomain.value ? boardData.value?.organizationId || null : null));
const boardMembers = computed(() => boardData.value?.boardMembers || []);
const linePhone = computed(() => organization.value?.phone_line_number || "");

useSeoMeta({
  title: () => (organization.value ? `Board of Directors - ${organization.value.name}` : "Board of Directors"),
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-8">
      <AppPageHeader title="Board roster" description="Meet the dedicated volunteers who serve on our board and help guide our community." />

      <slot name="tabs" />

      <p v-if="linePhone" class="t-text-secondary -mt-4" data-testid="board-phone-line">
        Call the board: <a :href="`tel:${linePhone}`" class="font-medium t-text underline">{{ formatPhone(linePhone) }}</a>
      </p>

      <MembersBoardTerms v-if="editOrgId" :org-id="editOrgId" />

      <template v-else>
        <div v-if="pending" class="flex items-center justify-center min-h-[300px]">
          <span class="spinner-ios spinner-ios--lg" role="status">
            <span class="sr-only">Loading…</span>
          </span>
        </div>
        <PagesBoardMembersSection v-else :board-members="boardMembers" :show-email="false" />
      </template>
    </PageContainer>
  </div>
</template>
