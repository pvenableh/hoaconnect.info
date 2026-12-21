<!--
  SummonMark: the assistant's one door in the page header, on every staff page
  (docs/plan-ai-companion.md §3.5).

  Quiet when nothing waits for this page or record: a sparkle, labelled "Ask
  about {page}". When cards wait here it shows how many and is labelled
  "{N} waiting. Review". Pressing it opens the panel on this page: on just the
  cards that wait here when there are any, else on a chat about the page. Opening costs nothing: no model is
  called and no credit is spent until a question is sent.

  It shows only what the person can use. Someone with the assistant gets "Ask
  about"; someone with only the review queue gets the mark only while something
  waits here (no "Ask about" that leads nowhere); someone with neither, and an
  owner, get nothing.

  The count is read once per page, and only when something waits somewhere in
  the community (the total the account menu already holds): with nothing
  waiting, a page view costs no request at all. A refusal (403 or 402) or any
  failure leaves the mark quiet, with no toast.
-->
<script setup lang="ts">
import { summonLabel } from "#core/shared/ai/waiting";

const props = defineProps<{ page?: string | null }>();

const { user } = useDirectusAuth();
const { isPreviewingMember } = useViewAs();
const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain, isPropertyManagerOfCurrentDomain } = useCurrentDomainAccess();
const { askOn, reviewOn, open, openReview } = useAiAssistant();
const { query } = useWaitingScope();
const route = useRoute();

const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
/** Everything waiting in the community, kept fresh by the account menu and every decision. */
const total = useAiPendingCount();

const isStaff = computed(
  () =>
    !!user.value &&
    !!route.params.slug &&
    !isPreviewingMember.value &&
    (isAdminOfCurrentDomain.value || isBoardMemberOfCurrentDomain.value || isPropertyManagerOfCurrentDomain.value),
);

/** Waiting for this page or record. */
const here = ref(0);
let sequence = 0;

async function refresh() {
  const mine = ++sequence;
  const orgId = selectedOrgId.value;
  // Only drawn after the shell has mounted (HeaderOutlet), so this never runs on the server.
  if (!isStaff.value || !reviewOn.value || !orgId || total.value <= 0) {
    here.value = 0;
    return;
  }
  try {
    const res = await $fetch<{ count: number }>("/api/ai/actions/pending-count", {
      query: { orgId, ...query.value },
    });
    if (mine === sequence) here.value = Number(res.count) || 0;
  } catch {
    // Refused or failed: quiet, never a toast.
    if (mine === sequence) here.value = 0;
  }
}
watch([() => JSON.stringify(query.value), selectedOrgId, total, reviewOn, isStaff], refresh, { immediate: true });

/** What it shows: the count only for someone who can open the cards. */
const waiting = computed(() => (reviewOn.value ? here.value : 0));
const shown = computed(() => isStaff.value && (askOn.value || waiting.value > 0));
const label = computed(() => summonLabel(props.page, waiting.value));

function press() {
  // Only this page's cards; with none, the panel opens on this page's chat.
  if (waiting.value > 0) openReview({ here: true });
  else open();
}
</script>

<template>
  <AppButton
    v-if="shown"
    type="button"
    size="sm"
    :variant="waiting > 0 ? 'secondary' : 'ghost'"
    class="summon-mark"
    :aria-label="label"
    :title="label"
    :data-waiting="waiting > 0 ? waiting : undefined"
    data-summon-mark
    @click="press"
  >
    <Icon name="lucide:sparkles" class="size-4" aria-hidden="true" />
    <span v-if="waiting > 0" class="summon-mark__count" data-summon-count>{{ waiting > 99 ? "99+" : waiting }}</span>
    <span class="summon-mark__text type-meta">{{ waiting > 0 ? "waiting" : "Ask" }}</span>
  </AppButton>
</template>

<style scoped>
.summon-mark {
  flex: none;
  gap: 0.375rem;
  min-height: 44px;
  min-width: 44px;
  /* Filled at every width: as bare text beside the title it was easy to miss. */
  border-radius: var(--r-capsule);
  background: color-mix(in srgb, var(--theme-text-primary) 8%, transparent);
  color: var(--theme-text-primary);
}
.summon-mark:hover {
  background: color-mix(in srgb, var(--theme-text-primary) 14%, transparent);
}
.summon-mark__count {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
/* On a phone the mark is a round button the size of the ⋯ beside it, with the
   count on its corner as every other badge; the words are its label. */
.summon-mark__text {
  display: none;
}
@media (max-width: 639.98px) {
  .summon-mark {
    position: relative;
    width: 44px;
    height: 44px;
    padding: 0;
  }
  .summon-mark__count {
    position: absolute;
    top: -2px;
    right: -2px;
    display: grid;
    place-items: center;
    min-width: 1.125rem;
    height: 1.125rem;
    padding: 0 0.25rem;
    border-radius: var(--r-capsule);
    background: var(--destructive);
    color: var(--destructive-foreground);
    font-size: 0.6875rem;
    line-height: 1;
  }
}
@media (min-width: 640px) {
  .summon-mark {
    min-height: 2rem;
    padding-inline: 0.75rem;
  }
  .summon-mark__text {
    display: inline;
    color: inherit;
  }
}
</style>
