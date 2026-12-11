<script setup lang="ts">
/**
 * AdminProfileChangeDiff — one resident's profile change as before → after
 * (docs/plan-ux-rollout.md W6.2): the desk's side panel and the phone's
 * sheet on `admin/approvals`. "On file" shows where the request carries it
 * (name, phone, mailing address); vehicles, pets and leases show what is
 * asked, with the lease's tenant and signed document.
 */
import { approvalAge } from "#core/shared/money/approval-order";
import { changeLabel, currentValue, proposedValue, type ChangeRequestRow } from "#core/shared/units/profile-change-summary";

const props = defineProps<{ change: ChangeRequestRow; documentUrl?: string | null }>();

const before = computed(() => currentValue(props.change));
const after = computed(() => proposedValue(props.change));
const removing = computed(() => props.change.action === "delete");
const submitted = computed(() => {
  const d = props.change.date_created;
  if (!d) return "";
  const when = new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const ago = approvalAge(d);
  return ago === "today" ? `Sent ${when} (today)` : `Sent ${when} · waiting ${ago}`;
});
</script>

<template>
  <div class="space-y-3" data-testid="profile-change-diff">
    <p class="type-meta t-text-muted">{{ changeLabel(change) }}<template v-if="submitted"> · {{ submitted }}</template></p>
    <AppGroupedList as="dl">
      <AppGroupedField v-if="before !== null" label="On file" :value="before" />
      <AppGroupedField :label="removing ? 'Remove' : before !== null ? 'Change to' : 'Asked for'" :value="after" />
      <AppGroupedField v-if="change.kind === 'lease' && change.payload?.tenant_email" label="Tenant email" :value="change.payload.tenant_email" />
    </AppGroupedList>
    <a
      v-if="documentUrl"
      :href="documentUrl"
      target="_blank"
      rel="noopener"
      class="type-meta t-text-accent inline-flex items-center gap-1 hover:underline"
    >
      <Icon name="lucide:paperclip" class="size-3.5" /> {{ change.payload?.document_name || "Signed lease" }}
    </a>
    <p v-if="change.note" class="text-sm t-text-muted italic">“{{ change.note }}”</p>
  </div>
</template>
