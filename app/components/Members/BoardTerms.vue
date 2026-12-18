<!--
  MembersBoardTerms: the board's terms, edited in place (docs/spec-community-simple.md 5.2).
  Used on Members > Board and on /[slug]/board for an admin: As of, Add, End term,
  Change office, Correct, Delete. Everything goes through /api/org/board-terms/*,
  which are admin only, so show this to admins only.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { isCurrentBoardTerm } from "#core/shared/roles/role-context";
import { endReasonLabel, officeLabel } from "#core/shared/responsibilities/config";
import { failureReason } from "#core/shared/failure-reason";
import type { BoardTermAction, BoardTermForSheet } from "~/components/Members/BoardTermSheets.vue";

const props = defineProps<{ orgId: string }>();
const orgId = computed(() => props.orgId);

const { confirm } = useConfirm();
const { list: listMembers } = useDirectusItems("hoa_members");
const { data: boardTerms, refresh: refreshBoardTerms } = await useBoardTerms(orgId);

// The Position picker offers ACTIVE members only, so a former resident cannot be appointed.
const { data: activeMembers } = await useAsyncData(
  `board-term-members-${props.orgId}`,
  async () => {
    try {
      return ((await listMembers({
        fields: ["id", "first_name", "last_name"],
        filter: { organization: { _eq: props.orgId }, status: { _eq: "active" } },
        sort: ["last_name", "first_name"],
        limit: -1,
      })) as any[]) || [];
    } catch (error) {
      console.error("Error fetching members:", error);
      return [];
    }
  },
  { watch: [orgId], server: false }
);

// Delete holds a second press while the first is in flight.
const rows = useSaving({ rows: true });

// Board title options
const boardTitleOptions = [
  { value: "president", label: "President" },
  { value: "vice_president", label: "Vice President" },
  { value: "secretary", label: "Secretary" },
  { value: "treasurer", label: "Treasurer" },
  { value: "director", label: "Director" },
];

// The Board tab shows the board as it stood on a day (plan §3.4, "As of").
// Today by default. "In office" is the one definition the rest of the app
// uses, `isCurrentBoardTerm` (a published term whose dates include the day).
const localToday = () => new Date().toLocaleDateString("en-CA");
const boardAsOf = ref(localToday());
const boardAsOfIsToday = computed(() => !boardAsOf.value || boardAsOf.value === localToday());
const boardDay = computed(() => boardAsOf.value || localToday());

const activeBoardTerms = computed(() =>
  (boardTerms.value || []).filter((term: any) => isCurrentBoardTerm(term, boardDay.value))
);

const pastBoardTerms = computed(() =>
  (boardTerms.value || []).filter((term: any) => !isCurrentBoardTerm(term, boardDay.value))
);

// A term can still be ended or moved to another office while it has not ended:
// no recorded reason, and no end date already behind us.
const isOpenTerm = (term: any) =>
  !term.end_reason && (!term.term_end || String(term.term_end).slice(0, 10) >= localToday());

const termPerson = (term: any): string =>
  [term.hoa_member?.first_name, term.hoa_member?.last_name].filter(Boolean).join(" ") ||
  term.holder_name ||
  "Former member";

const termInitials = (term: any): string =>
  term.hoa_member
    ? `${term.hoa_member.first_name?.[0] || ""}${term.hoa_member.last_name?.[0] || ""}`
    : (termPerson(term)[0] ?? "");

// The three actions on a term, each a sheet (components/Members/BoardTermSheets.vue).
const termAction = ref<BoardTermAction | null>(null);
const termForAction = ref<BoardTermForSheet | null>(null);
const startTermAction = (action: BoardTermAction, term: any) => {
  termForAction.value = term;
  termAction.value = action;
};

// Add a board position. Edit, end and change office are the sheets above
// (components/Members/BoardTermSheets.vue); Delete is below.
const showBoardModal = ref(false);
const savingTerm = useSaving();
const boardForm = reactive({
  hoa_member: null as string | null,
  title: "director" as string,
  term_start: "",
  term_end: "",
  message: "",
  status: "published" as string,
});

const resetBoardForm = () => {
  boardForm.hoa_member = null;
  boardForm.title = "director";
  boardForm.term_start = "";
  boardForm.term_end = "";
  boardForm.message = "";
  boardForm.status = "published";
};

const handleAddBoardTerm = () => {
  resetBoardForm();
  showBoardModal.value = true;
};

const handleSubmitBoardTerm = async () => {
  if (!boardForm.hoa_member) {
    toast.error("Please select a member");
    return;
  }

  await savingTerm.run(async () => {
    try {
      // Through the board-term route, which checks the person is a member of
      // this community (Directus cannot).
      await $fetch("/api/org/board-terms", {
        method: "POST",
        body: {
          orgId: orgId.value,
          hoa_member: boardForm.hoa_member,
          title: boardForm.title,
          term_start: boardForm.term_start || null,
          term_end: boardForm.term_end || null,
          message: boardForm.message || null,
          status: boardForm.status,
        },
      });
      toast.success("Board position added");

      await refreshBoardTerms();
      showBoardModal.value = false;
      resetBoardForm();
    } catch (error: any) {
      console.error("Save error:", error);
      toast.error(failureReason(error, "Failed to save board position"));
    }
  });
};

// Delete is for a term entered by mistake. A real term that is over is End
// term, which keeps it. The route refuses (409) while a register job or a
// meeting's attendance depends on the term, and says which; its message is
// shown as it comes.
const handleDeleteBoardTerm = async (term: any) => {
  const ok = await confirm({
    title: `Delete ${termPerson(term)} as ${officeLabel(term.title)}?`,
    body: "Use this only for a term entered by mistake. A real term that is over should be ended, so the history stays. This cannot be undone.",
    confirmLabel: "Delete Term",
    destructive: true,
  });
  if (!ok) return;

  await rows.run(term.id, async () => {
    try {
      await $fetch(`/api/org/board-terms/${term.id}`, { method: "DELETE", query: { orgId: orgId.value } });
      await refreshBoardTerms();
      toast.success("Board position deleted");
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't delete that board position"));
    }
  });
};

const formatBoardTitle = (title: string | null): string => {
  if (!title) return "Board Member";
  const option = boardTitleOptions.find((o) => o.value === title);
  return option?.label || title.replace(/_/g, " ");
};

const getBoardTitleColor = (title: string | null): string => {
  const colors: Record<string, string> = {
    president: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200",
    vice_president: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200",
    secretary: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200",
    treasurer: "bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-200",
    director: "t-bg-subtle t-text-secondary",
  };
  return colors[title || ""] || "t-bg-subtle t-text-secondary";
};

// A date-only value (a term's start or end, the As of day) is a day, not a
// moment: reading "2025-01-01" as midnight UTC shows it as Dec 31 west of UTC.
const formatDay = (date: string) => {
  const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
};
</script>

<template>
  <div class="space-y-6" data-testid="board-terms">
            <!-- Info Box -->
            <AppCard class="bg-info/10">
              <CardContent class="pt-6">
                <p class="text-sm t-text">
                  <strong>Manage your HOA Board:</strong>
                  Assign board positions to members. Active board members will be displayed on the public Board page.
                  When the board changes, end the term or change the office rather than editing it: the history stays.
                </p>
              </CardContent>
            </AppCard>

            <!-- As of · Add -->
            <div class="flex flex-wrap items-end justify-between gap-3">
              <div class="flex items-end gap-2">
                <div class="grid gap-1.5">
                  <Label for="board-as-of">As of</Label>
                  <DateInput id="board-as-of" v-model="boardAsOf" class="w-44" />
                </div>
                <AppButton v-if="!boardAsOfIsToday" variant="ghost" size="sm" @click="boardAsOf = localToday()">
                  Today
                </AppButton>
              </div>
              <AppButton @click="handleAddBoardTerm">
                <Icon name="lucide:plus" class="w-4 h-4 mr-2" />
                Add Board Position
              </AppButton>
            </div>

            <!-- Current Board Members -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>{{ boardAsOfIsToday ? "Current Board Members" : `Board on ${formatDay(boardDay)}` }}</CardTitle>
                <CardDescription>
                  {{
                    boardAsOfIsToday
                      ? "Active board positions displayed on your public Board page"
                      : "Who held a seat on that day. The public Board page shows today's board."
                  }}
                </CardDescription>
              </div>
              <CardContent>
                <div v-if="activeBoardTerms?.length" class="space-y-3">
                  <div
                    v-for="term in activeBoardTerms"
                    :key="term.id"
                    class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-lg hover:t-bg-subtle"
                  >
                    <div class="flex items-center gap-4">
                      <div
                        class="w-12 h-12 rounded-full flex items-center justify-center text-lg font-semibold"
                        :class="getBoardTitleColor(term.title)"
                      >
                        {{ termInitials(term) }}
                      </div>
                      <div>
                        <p class="font-medium">{{ termPerson(term) }}</p>
                        <span class="type-meta font-medium t-text-secondary">{{ formatBoardTitle(term.title) }}</span>
                        <p v-if="term.term_start || term.term_end" class="text-xs t-text-muted mt-1">
                          <span v-if="term.term_start">{{ formatDay(term.term_start) }}</span>
                          <span v-if="term.term_start && term.term_end"> - </span>
                          <span v-if="term.term_end">{{ formatDay(term.term_end) }}</span>
                          <span v-if="term.term_start && !term.term_end"> - Present</span>
                          <span v-if="term.end_reason"> · {{ endReasonLabel(term.end_reason) }}</span>
                        </p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <template v-if="isOpenTerm(term)">
                        <AppButton variant="outline" size="sm" @click="startTermAction('end', term)">End term</AppButton>
                        <AppButton variant="outline" size="sm" @click="startTermAction('change-office', term)">
                          Change office
                        </AppButton>
                      </template>
                      <AppButton variant="outline" size="sm" @click="startTermAction('correct', term)">Correct</AppButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                            <Icon name="lucide:more-horizontal" />
                          </AppButton>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent align="end">
                          <DropdownMenuItem class="text-destructive" @click="handleDeleteBoardTerm(term)">
                            <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" />
                            Delete (entered by mistake)
                          </DropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
                <AppEmptyState
                  v-else
                  icon="lucide:award"
                  :title="boardAsOfIsToday ? 'No active board members' : 'No board seats on that day'"
                  :description="
                    boardAsOfIsToday
                      ? 'Board positions added here appear on your community\'s public Board page.'
                      : 'No published term includes that date.'
                  "
                />
              </CardContent>
            </AppCard>

            <!-- Past Board Members -->
            <AppCard v-if="pastBoardTerms?.length">
              <div class="p-6 space-y-1.5">
                <CardTitle>{{ boardAsOfIsToday ? "Past Board Members" : "Other terms" }}</CardTitle>
                <CardDescription>
                  {{
                    boardAsOfIsToday
                      ? "Terms that have ended, have not started, or are hidden"
                      : "Terms that did not include that day"
                  }}
                </CardDescription>
              </div>
              <CardContent>
                <div class="space-y-3">
                  <div
                    v-for="term in pastBoardTerms"
                    :key="term.id"
                    class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-lg t-bg-subtle"
                  >
                    <div class="flex items-center gap-4">
                      <div
                        class="w-10 h-10 rounded-full flex items-center justify-center text-sm font-semibold t-bg-alt t-text-secondary"
                      >
                        {{ termInitials(term) }}
                      </div>
                      <div>
                        <p class="font-medium t-text-secondary">{{ termPerson(term) }}</p>
                        <span class="text-xs t-text-muted">
                          {{ formatBoardTitle(term.title) }}
                          <template v-if="term.status !== 'published'"> · {{ term.status }}</template>
                        </span>
                        <p v-if="term.term_start || term.term_end" class="text-xs t-text-muted mt-1">
                          <span v-if="term.term_start">{{ formatDay(term.term_start) }}</span>
                          <span v-if="term.term_start && term.term_end"> - </span>
                          <span v-if="term.term_end">{{ formatDay(term.term_end) }}</span>
                          <span v-if="term.end_reason"> · {{ endReasonLabel(term.end_reason) }}</span>
                        </p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2">
                      <template v-if="isOpenTerm(term)">
                        <AppButton variant="outline" size="sm" @click="startTermAction('end', term)">End term</AppButton>
                        <AppButton variant="outline" size="sm" @click="startTermAction('change-office', term)">
                          Change office
                        </AppButton>
                      </template>
                      <AppButton variant="outline" size="sm" @click="startTermAction('correct', term)">Correct</AppButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger as-child>
                          <AppButton variant="ghost" size="icon-sm" aria-label="More actions" title="More actions">
                            <Icon name="lucide:more-horizontal" />
                          </AppButton>
                        </DropdownMenuTrigger>
                        <AppDropdownMenuContent align="end">
                          <DropdownMenuItem class="text-destructive" @click="handleDeleteBoardTerm(term)">
                            <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" />
                            Delete (entered by mistake)
                          </DropdownMenuItem>
                        </AppDropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </div>
              </CardContent>
            </AppCard>

        <!-- Add Board Position. Correct, End term and Change office are MembersBoardTermSheets. -->
        <AppBottomSheet
          v-model:open="showBoardModal"
          title="Add Board Position"
          description="Assign a board position to a member. Active positions will be displayed on the public Board page."
          size="md"
        >
            <form id="board-position-form" :ref="savingTerm.root" class="grid gap-4 py-4" @submit.prevent="handleSubmitBoardTerm">
              <div class="grid gap-2">
                <Label for="board-member">Member</Label>
                <select
                  id="board-member"
                  v-model="boardForm.hoa_member"
                  class="w-full p-2 border rounded"
                >
                  <option :value="null">Select a member...</option>
                  <option
                    v-for="member in activeMembers"
                    :key="member.id"
                    :value="member.id"
                  >
                    {{ member.first_name }} {{ member.last_name }}
                  </option>
                </select>
                <p v-if="!activeMembers?.length" class="text-xs t-text-muted">
                  No active members available. Add members first.
                </p>
              </div>

              <div class="grid gap-2">
                <Label for="board-title">Position</Label>
                <select
                  id="board-title"
                  v-model="boardForm.title"
                  class="w-full p-2 border rounded"
                >
                  <option
                    v-for="option in boardTitleOptions"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
              </div>

              <div class="grid grid-cols-2 gap-4">
                <div class="grid gap-2">
                  <Label for="term-start">Term Start</Label>
                  <DateInput
                    id="term-start"
                    v-model="boardForm.term_start"
                  />
                </div>
                <div class="grid gap-2">
                  <Label for="term-end">Term End</Label>
                  <DateInput
                    id="term-end"
                    v-model="boardForm.term_end"
                  />
                  <p class="text-xs t-text-muted">Leave empty for ongoing</p>
                </div>
              </div>

              <div class="grid gap-2">
                <Label for="board-message">Bio/Message (optional)</Label>
                <AppTextarea
                  id="board-message"
                  v-model="boardForm.message"
                  placeholder="Brief bio or message from this board member..."
                  rows="3"
                />
              </div>

              <div class="grid gap-2">
                <Label for="board-status">Status</Label>
                <select
                  id="board-status"
                  v-model="boardForm.status"
                  class="w-full p-2 border rounded"
                >
                  <option value="published">Published (Active)</option>
                  <option value="draft">Draft (Hidden)</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </form>
            <template #footer>
              <AppButton
                type="button"
                @click="
                  showBoardModal = false;
                  resetBoardForm();
                "
                variant="outline"
              >
                Cancel
              </AppButton>
              <AppButton type="submit" form="board-position-form" :saving="savingTerm.is()">Save Position</AppButton>
            </template>
        </AppBottomSheet>

        <MembersBoardTermSheets
          v-if="orgId"
          v-model:action="termAction"
          :org-id="orgId"
          :term="termForAction"
          @saved="refreshBoardTerms"
        />
  </div>
</template>
