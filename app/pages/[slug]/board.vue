<script setup lang="ts">
import { formatPhone } from "#core/shared/phone/numbers";
// Board of Directors — a WORKSPACE page (like /rules): renders inside the auth
// layout chrome (sidebar/dock) so members and admins reach it from the People
// section without being dumped onto a chromeless public page. Logged-in only.
// nav-gate: refuses the page when the community hides its board (show_board).
definePageMeta({ middleware: ["auth", "subscription", "nav-gate"], layout: "auth" });

const route = useRoute();
const slug = computed(() => route.params.slug as string);

// An admin edits the roster here (add a seat, change office, end a term). Everyone
// else reads it. The /api/org/board-terms routes are admin only.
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
  hoa_member: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
  } | null;
}

const { data: organization } = await useAsyncData(
  `organization-${slug.value}`,
  () => $fetch<BoardPageOrganization>(`/api/hoa/find?slug=${slug.value}`)
);

const { data: boardData, pending } = await useAsyncData(
  `board-members-${slug.value}`,
  () =>
    $fetch<{ organizationId: string; boardMembers: BoardMemberTerm[] }>(
      `/api/hoa/board-members?slug=${slug.value}`
    )
);

// The org this page is for, from the slug: an admin of this domain edits it.
const editOrgId = computed(() => (isAdminOfCurrentDomain.value ? boardData.value?.organizationId || null : null));
const boardMembers = computed(() => boardData.value?.boardMembers || []);
const linePhone = computed(() => organization.value?.phone_line_number || "");

useSeoMeta({
  title: () =>
    organization.value
      ? `Board of Directors - ${organization.value.name}`
      : "Board of Directors",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-8">
      <AppPageHeader title="Board roster" description="Meet the dedicated volunteers who serve on our board and help guide our community." />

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
