<script setup lang="ts">
/**
 * The one confirm for Post and Post changes (docs/plan-meeting-papers.md §5). It
 * says what posting does, in order. MP.6 puts the "email N owners" tick box in
 * the `send` slot and reads `recipients` from the dry run; MP.5's PDF line joins
 * the list when posting draws one.
 *
 * MP.6: the tick box. `notice` is the post route's dry run (the count an email would
 * really reach); `send` is the tick (v-model), set by the page to the §5 default (on for a first
 * post, off for a repost and for an agenda whose meeting has passed). The title names the count
 * when it is ticked: "Post the agenda and email 48 owners?".
 */
export interface PaperNoticePlan {
  /** People an email would reach; null while it is being counted. */
  recipients: number | null;
  /** Who the meeting is open to: all, owners, tenants, board_members. */
  audience: string;
  demo: boolean;
  /** Why an email cannot go, when it cannot. */
  emailBlocked: string | null;
  alreadyTold: number;
  /** People who would get the bell and push, their own choices respected; 0 when nothing can go. */
  notified: number;
}
const NOUN: Record<string, string> = { all: "members", owners: "owners", tenants: "tenants", board_members: "board members" };
const props = defineProps<{
  open: boolean;
  /** An earlier version is already posted: this is Post changes. */
  revising: boolean;
  /** "agenda" or "minutes", in the community's words. */
  word: string;
  saving: boolean;
  root: (el: any) => void;
  notice?: PaperNoticePlan | null;
  send?: boolean;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; "update:send": [value: boolean]; confirm: [] }>();
const count = computed(() => props.notice?.recipients ?? null);
const noun = computed(() => (count.value === 1 ? (NOUN[props.notice?.audience ?? "all"] ?? "members").replace(/s$/, "") : (NOUN[props.notice?.audience ?? "all"] ?? "members")));
const canEmail = computed(() => !!props.notice && !props.notice.demo && !props.notice.emailBlocked && (count.value ?? 0) > 0);
/** The in-app notice (bell and push) is offered when email cannot go but it can; never when the server would send nothing. */
const inAppCount = computed(() => (props.notice && props.notice.emailBlocked !== "no-log" && props.notice.emailBlocked !== "unavailable" ? props.notice.notified : 0));
const canNotify = computed(() => !canEmail.value && inAppCount.value > 0);
const canSend = computed(() => canEmail.value || canNotify.value);
const sending = computed(() => props.send === true && canSend.value);
const title = computed(() => {
  const base = props.revising ? `Post your changes to the ${props.word}` : `Post the ${props.word}`;
  if (!sending.value) return `${base}?`;
  return canEmail.value ? `${base} and email ${count.value} ${noun.value}?` : `${base} and notify ${inAppCount.value} ${inAppCount.value === 1 ? "member" : "members"}?`;
});
const why = computed(() => {
  const n = props.notice;
  if (!n) return "Counting who would get an email…";
  if (n.emailBlocked === "no-log") return "Notices aren't set up for this community yet, so nobody will be emailed or notified.";
  if (n.emailBlocked) return "Couldn't check who would be told, so nobody will be emailed or notified. You can still post.";
  if (canNotify.value) return n.demo ? "A demo community sends no email." : "Nobody this reaches has email on for meetings.";
  if (n.demo) return "A demo community sends no email.";
  if ((count.value ?? 0) === 0) return n.alreadyTold ? "Everyone this reaches already has this version." : "Nobody this reaches has meeting notices on.";
  return "";
});
</script>

<template>
  <AppBottomSheet :open="open" :title="title" description="One step, in this order." size="sm" @update:open="emit('update:open', $event)">
    <form :ref="root" class="space-y-4 py-2" data-testid="paper-post-form" @submit.prevent="notice && emit('confirm')">
      <ol class="list-decimal space-y-1 pl-5 text-sm t-text">
        <li>Freezes what you wrote as the posted {{ word }}.</li>
        <li>Shows it on the meeting page to everyone the meeting is open to.</li>
        <li>Updates the plain-text {{ word }} the reminder email and the assistant read.</li>
        <li v-if="sending && canEmail">Emails the {{ word }}, with a link to the PDF, to {{ count }} {{ noun }}, and sends a bell and push to those who have them on.</li>
        <li v-else-if="sending">Sends a bell and push about the {{ word }} to {{ inAppCount }} {{ inAppCount === 1 ? "member" : "members" }}.</li>
      </ol>
      <p v-if="revising" class="type-meta">Members keep seeing the posted version until you post, and this replaces it.</p>
      <div data-testid="paper-send-slot" class="space-y-1">
        <label v-if="canSend" class="flex items-start gap-2 text-sm t-text">
          <input type="checkbox" class="mt-1" :checked="send === true" data-testid="paper-send" @change="emit('update:send', ($event.target as HTMLInputElement).checked)" />
          <span v-if="canEmail">Email the {{ word }} to {{ count }} {{ noun }}</span>
          <span v-else>Notify {{ inAppCount }} {{ inAppCount === 1 ? "member" : "members" }} in the app</span>
        </label>
        <p v-if="why" class="type-meta" role="status" data-testid="paper-send-why">{{ why }}</p>
        <p v-else-if="canSend && notice && notice.alreadyTold" class="type-meta">{{ notice.alreadyTold }} already got this version and won't get it twice.</p>
        <slot name="send" />
      </div>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
        <!-- Not until the count is in: a post made while counting would tell nobody. -->
        <AppButton type="submit" :disabled="!notice" :saving="saving" saving-label="Posting…" data-testid="paper-post-confirm">{{ revising ? "Post changes" : "Post" }}</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
