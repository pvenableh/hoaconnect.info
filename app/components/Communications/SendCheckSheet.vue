<!--
  CommunicationsSendCheckSheet — the composer's last step before Send
  (docs/email-composer-tracking-plan.md, H5). It asks the server who the picked
  audience is right now (send-check.post.ts, a dry run), lists what is wrong or
  doubtful (core/shared/email/preflight.ts), and lets the sender leave people out.

  A block stops the send; a warning needs a tick; a note needs nothing. If the check
  can't be read, Send stays off: a merge mistake reaches every resident.
  It sends nothing itself: `send` carries the ids the server resolved.
-->
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { preflightAllows } from "#core/shared/email/preflight";
import { HELD_LABEL, recipientIdsFor, sendChecklist, sendingTo, type SendCheckResult } from "#core/shared/email/send-check";
import { sendConfirm } from "#core/shared/email/notice";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  open: boolean;
  /** What POST /api/org/communications/send-check takes: the email as it would be sent. */
  request: Record<string, unknown> & { subject: string };
  /** The author's words as checkable HTML (merge-check.ts). */
  html: string;
  /** Null: not known, so not asked about. */
  testSent: boolean | null;
  /** A public email goes to all members, so nobody can be left out of it. */
  everyone?: boolean;
}>();
const emit = defineEmits<{
  "update:open": [open: boolean];
  send: [to: { recipientIds: string[]; leftOut: number }];
}>();

const check = ref<SendCheckResult | null>(null);
const failure = ref<string | null>(null);
const excluded = ref<Set<string>>(new Set());
const known = ref<Set<string>>(new Set());
const showPeople = ref(false);
const query = ref("");

let asked = 0;
async function load() {
  const mine = ++asked;
  check.value = null;
  failure.value = null;
  try {
    const result = await $fetch<SendCheckResult>("/api/org/communications/send-check", { method: "POST", body: props.request });
    if (mine === asked) check.value = result;
  } catch (e) {
    if (mine === asked) failure.value = failureReason(e, "We couldn't check who gets this");
  }
}
watch(
  () => props.open,
  (open) => {
    asked++;
    if (!open) return;
    excluded.value = new Set();
    known.value = new Set();
    showPeople.value = false;
    query.value = "";
    void load();
  },
  { immediate: true }
);

const going = computed(() => (check.value ? sendingTo(check.value, excluded.value) : []));
const held = computed(() => check.value?.people.filter((p) => p.held).length ?? 0);
const items = computed(() =>
  check.value
    ? sendChecklist(check.value, excluded.value, { subject: props.request.subject, html: props.html, testSent: props.testSent })
    : []
);
const ready = computed(() => !!check.value && preflightAllows(items.value, known.value));
const words = computed(() => sendConfirm(going.value.length, props.request.subject));
const matching = computed(() => {
  const q = query.value.trim().toLowerCase();
  const people = check.value?.people ?? [];
  return q ? people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(q)) : people;
});

const toggled = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

const send = () => {
  if (!check.value || !ready.value) return;
  emit("send", { recipientIds: recipientIdsFor(check.value, excluded.value), leftOut: excluded.value.size });
};
</script>

<template>
  <AppBottomSheet
    :open="open"
    :title="check ? words.title : 'Before it goes'"
    :description="check ? words.body : undefined"
    :dirty="false"
    @update:open="emit('update:open', $event)"
  >
    <div class="space-y-4" data-testid="send-check">
      <p v-if="failure" class="type-meta text-destructive" role="alert" data-testid="send-check-failed">{{ failure }}</p>
      <p v-else-if="!check" class="type-meta t-text-muted" role="status">Checking who gets this…</p>

      <template v-else>
        <ul v-if="items.length" class="space-y-3" aria-label="Before it goes" data-testid="send-checklist">
          <li v-for="item in items" :key="item.key" class="flex items-start gap-3" :data-level="item.level" :data-check="item.id">
            <input
              v-if="item.level === 'warn'"
              :id="`send-check-${item.key}`"
              type="checkbox"
              class="mt-1 h-4 w-4 shrink-0"
              :checked="known.has(item.key)"
              @change="known = toggled(known, item.key)"
            />
            <Icon
              v-else
              :name="item.level === 'block' ? 'lucide:circle-x' : 'lucide:info'"
              :class="['mt-0.5 h-4 w-4 shrink-0', item.level === 'block' ? 'text-destructive' : 't-text-muted']"
            />
            <component :is="item.level === 'warn' ? 'label' : 'div'" :for="item.level === 'warn' ? `send-check-${item.key}` : undefined">
              <span class="block text-sm font-medium break-words">{{ item.label }}</span>
              <span class="block text-xs t-text-muted">{{ item.detail }}</span>
              <span v-if="item.level === 'warn'" class="block text-xs t-text-secondary">Tick to send anyway.</span>
            </component>
          </li>
        </ul>
        <p v-else class="type-meta t-text-muted" data-testid="send-check-clear">Nothing to fix.</p>

        <div class="space-y-2">
          <p v-if="held" class="text-xs t-text-muted" data-testid="send-held">
            {{ held }} {{ held === 1 ? "person is" : "people are" }} skipped: a bounced address, or unsubscribed.
          </p>
          <AppButton
            type="button"
            variant="outline"
            size="sm"
            :aria-expanded="showPeople"
            data-testid="send-people-toggle"
            @click="showPeople = !showPeople"
          >
            {{ showPeople ? "Hide the list" : everyone ? "See who gets it" : "See who gets it, or leave someone out" }}
          </AppButton>
          <template v-if="showPeople">
            <p v-if="everyone" class="text-xs t-text-muted">A public email goes to all members. Make it private to leave someone out.</p>
            <AppInput v-model="query" type="search" placeholder="Search people" aria-label="Search people" />
            <ul class="max-h-64 space-y-1 overflow-y-auto" data-testid="send-people">
              <li v-for="p in matching" :key="p.id">
                <label class="flex items-center gap-3 py-1">
                  <input
                    type="checkbox"
                    class="h-4 w-4 shrink-0"
                    :checked="!p.held && !excluded.has(p.id)"
                    :disabled="!!p.held || everyone"
                    :data-person="p.id"
                    @change="excluded = toggled(excluded, p.id)"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm">{{ p.name }}</span>
                    <span class="block truncate text-xs t-text-muted">{{ p.email }}</span>
                  </span>
                  <span v-if="p.held" class="text-xs t-text-muted">{{ HELD_LABEL[p.held] }}</span>
                </label>
              </li>
            </ul>
          </template>
        </div>
      </template>
    </div>
    <template #footer>
      <AppButton type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton v-if="failure" type="button" data-testid="send-check-retry" @click="load">Try again</AppButton>
      <AppButton v-else type="button" :disabled="!ready" data-testid="send-check-send" @click="send">Send</AppButton>
    </template>
  </AppBottomSheet>
</template>
