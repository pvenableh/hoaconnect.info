<script setup lang="ts">
import { toast } from "vue-sonner";
import { INTERNAL_NOTES_KEY, mentionedUserIds } from "#core/app/composables/useComments";
import { failureReason } from "#core/shared/failure-reason";
import { useMentionable } from "#core/app/composables/useMentionable";

const props = withDefaults(
  defineProps<{
    targetCollection: string;
    targetId: string;
    organizationId: string | null;
    parentComment?: string | null;
    canPostInternal?: boolean;
    placeholder?: string;
    compact?: boolean;
    /**
     * Staff replying on a record (docs/plan-ux-rollout.md W7.2): the button
     * reads Reply (Add note when the switch is on), and the internal-note
     * switch says what it does in the field's placeholder.
     */
    reply?: boolean;
  }>(),
  {
    parentComment: null,
    canPostInternal: false,
    placeholder: "Add a comment… Use @ to mention someone",
    compact: false,
    reply: false,
  }
);

const emit = defineEmits<{ (e: "posted"): void; (e: "typing", on: boolean): void }>();

const { createComment } = useComments(props.targetCollection, () => props.targetId);
// Set by a CommentThread whose viewer reads and posts internal notes through a
// route (internalNotesUrl): an internal note goes there, not to Directus.
const internalNotes = inject(INTERNAL_NOTES_KEY, null);
const { paused: postingPaused, composerLine: postingPausedLine } = usePostingPause();

const body = ref("");
const attachments = ref<string[]>([]);
const isInternal = ref(false);
const saving = useSaving();
const editorRef = ref<{ clear: () => void; focus: () => void } | null>(null);
const switchId = useId();
// The @ list is who can read this comment: fewer once Internal note is on.
const { load: loadMentionable, mentionables, unreachedLine } = useMentionable({
  organizationId: () => props.organizationId,
  targetCollection: () => props.targetCollection,
  targetId: () => props.targetId,
  internal: () => isInternal.value,
  body: () => body.value,
});

const shownPlaceholder = computed(() =>
  props.reply && isInternal.value ? "Internal note: staff only, the resident never sees it" : props.placeholder
);
const submitLabel = computed(() =>
  props.parentComment || props.reply ? (isInternal.value ? "Add note" : "Reply") : "Comment"
);

/** Put the caret in the field; `internal` sets the switch first (staff only). */
function focus(internal?: boolean) {
  if (internal !== undefined && props.canPostInternal) isInternal.value = internal;
  editorRef.value?.focus();
}
defineExpose({ focus });

const isEmpty = computed(() => {
  const text = body.value.replace(/<[^>]*>/g, "").trim();
  return text.length === 0 && attachments.value.length === 0;
});

// A page that shows who else is replying listens (plan §3.1).
watch(isEmpty, (empty) => emit("typing", !empty));

const submit = async () => {
  if (isEmpty.value) return;
  await saving.run(async () => {
    try {
      // From the text as posted: a mention deleted before posting is not one.
      const mentionedUsers = mentionedUserIds(body.value);
      // Through the route only where the thread has one (a helper's view);
      // staff post internal notes to Directus like any comment.
      if (isInternal.value && internalNotes?.routed()) {
        await internalNotes.post({
          body: body.value,
          parentComment: props.parentComment,
          attachments: attachments.value,
          mentionedUsers,
        });
      } else {
        await createComment({
          body: body.value,
          parentComment: props.parentComment,
          attachments: attachments.value,
          isInternal: isInternal.value,
          mentionedUsers,
        });
      }
      body.value = "";
      attachments.value = [];
      isInternal.value = false;
      editorRef.value?.clear();
      emit("posted");
    } catch (e) {
      console.error("Failed to post comment:", e);
      toast.error(failureReason(e, "Your comment couldn't be posted. Try again."));
    }
  });
};
</script>

<template>
  <!-- Posting paused (docs/spec-member-restrictions.md): one line in the composer's place. -->
  <p v-if="postingPaused" class="text-sm t-text-muted" data-comment-composer-paused>{{ postingPausedLine }}</p>
  <div v-else :ref="saving.root" class="space-y-2" @focusin="loadMentionable">
    <ChannelsChannelEditor
      ref="editorRef"
      v-model="body"
      v-model:attachments="attachments"
      :organization-id="organizationId"
      :placeholder="shownPlaceholder"
      :show-toolbar="!compact"
      allow-file-attachments
      upload-source="comment"
      :mentionables="mentionables"
      @submit="submit"
    />

    <p v-if="unreachedLine" role="status" class="text-xs t-text-muted" data-testid="comment-mention-unreached">{{ unreachedLine }}</p>

    <!-- Pending attachment chips -->
    <div v-if="attachments.length" class="flex flex-wrap gap-1.5">
      <span
        v-for="id in attachments"
        :key="id"
        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md t-bg-subtle text-xs t-text-secondary"
      >
        <Icon name="lucide:paperclip" class="w-3 h-3" />
        Attachment
        <ActionButton
          size="xs"
          class="-my-1"
          icon="lucide:x"
          title="Remove attachment"
          @click="attachments = attachments.filter((a) => a !== id)"
        />
      </span>
    </div>

    <div class="flex items-center justify-between">
      <div v-if="canPostInternal" class="inline-flex items-center gap-2" data-testid="comment-internal">
        <AppSwitch :id="switchId" v-model="isInternal" />
        <label :for="switchId" class="inline-flex items-center gap-1.5 text-xs t-text-muted cursor-pointer select-none">
          <Icon name="lucide:lock" class="w-3 h-3" aria-hidden="true" />
          Internal note
        </label>
      </div>
      <span v-else />

      <AppButton
        size="sm"
        class="rounded-full"
        :saving="saving.is()"
        saving-label="Posting…"
        :disabled="isEmpty"
        data-testid="comment-submit"
        @click="submit"
      >
        {{ submitLabel }}
      </AppButton>
    </div>
  </div>
</template>
