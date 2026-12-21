<script setup lang="ts">
// One HITL proposal card: what the assistant wants to do, and the human's
// controls. Pending → Approve / Skip / Edit; executed → Undo (when reversible).
// Renders generically from the proposal's preview so every action type is
// covered without a per-type template. (Phase 4.)
import type { AiActionRow } from "#core/app/composables/useAiActions";
import { isAutoExpired } from "#core/shared/ai/actions";
import { followThrough, type FollowNext } from "#core/shared/ai/follow-through";
import { isLetterType } from "#core/shared/ai/letter";
import { sanitizeRichText } from "#core/shared/rich-text";
import { SKIP_REASONS, SKIP_REASON_LABELS, type SkipReason } from "#core/shared/ai/feedback";

const props = defineProps<{
  action: AiActionRow;
  busy?: boolean;
  /**
   * The parent's `@edit` listener, taken as a prop so its answer can be waited
   * for: false, or a throw, keeps the editor open with the text.
   */
  onEdit?: (id: string, payload: Record<string, any>) => unknown;
  /** The other cards the host holds, so a follow-up already made is not offered twice. */
  siblings?: AiActionRow[];
  /** The host can send the assistant a request: only then is an "ask" next step offered. */
  canAsk?: boolean;
  /** Say nothing after the decision (a batch was approved and said one thing for all). */
  quiet?: boolean;
}>();
const emit = defineEmits<{
  (e: "approve", id: string): void;
  (e: "reject", id: string): void;
  (e: "undo", id: string): void;
  /** The person pressed the next step. A page opens on its own; the host runs a request to the assistant. */
  (e: "follow", next: FollowNext): void;
}>();
const editSaving = useSaving();
/** Which button was pressed, so `busy` is drawn on it alone. */
const pressed = ref<"approve" | "reject" | "undo" | null>(null);
const skipWhy = useSkipWhy();
function press(verb: "approve" | "reject" | "undo") {
  pressed.value = verb;
  if (verb === "reject") skipWhy.begin(props.action.id);
  if (verb === "approve") emit("approve", props.action.id);
  else if (verb === "reject") emit("reject", props.action.id);
  else emit("undo", props.action.id);
}
const isLetter = computed(() => isLetterType(props.action.action_type));
// What comes after the decision: one sentence, read from what really ran.
const follow = computed(() =>
  props.quiet ? null : followThrough(props.action, { siblings: props.siblings, canAsk: props.canAsk, now: Date.now() })
);
const showsSaving = (verb: "approve" | "reject" | "undo") => !!props.busy && !editSaving.active.value && pressed.value === verb;
watch(() => props.busy, (b) => !b && (pressed.value = null));

const ACTION_ICON: Record<string, string> = {
  create_task: "lucide:check-square", add_comment: "lucide:message-square",
  create_request: "lucide:clipboard-list", update_request_status: "lucide:refresh-cw",
  assign_request: "lucide:user-plus", update_member_field: "lucide:user-cog",
  log_violation: "lucide:alert-triangle", assign_vendor: "lucide:hard-hat",
  schedule_meeting: "lucide:calendar-plus", set_due_date: "lucide:calendar-clock",
  send_email: "lucide:mail", post_announcement: "lucide:megaphone", notify_board: "lucide:users",
};
const icon = computed(() => ACTION_ICON[props.action.action_type] || "lucide:sparkles");

const STATUS_STYLE: Record<string, string> = {
  pending: "text-amber-700 bg-amber-100 dark:text-amber-300 dark:bg-amber-500/15",
  executed: "text-emerald-700 bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-500/15",
  rejected: "t-text-muted t-bg-subtle",
  failed: "text-red-700 bg-red-100 dark:text-red-300 dark:bg-red-500/15",
  approved: "text-blue-700 bg-blue-100 dark:text-blue-300 dark:bg-blue-500/15",
};

// Human-readable preview lines (skip meta + long body fields, which render below).
const BODY_KEYS = new Set(["bodyHtml", "body", "content", "description", "agenda"]);
const previewLines = computed(() => {
  const p = props.action.preview || {};
  return Object.entries(p)
    .filter(([k, v]) => !["kind", "label", "note"].includes(k) && !BODY_KEYS.has(k) && v != null && v !== "")
    .map(([k, v]) => ({ label: k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), value: previewValue(v) }));
});
/**
 * A date reads as one: "December 24, 2026" for a plain date (a calendar day, so
 * no zone moves it), "January 7, 2027 at 1:00 PM" for a date with a time, in the
 * viewer's own zone. Anything else shows as it is.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function previewValue(v: unknown): string {
  const s = String(v);
  const day = ISO_DATE.exec(s);
  if (day) {
    const d = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  }
  if (!ISO_DATETIME.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const date = d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${date} at ${time}`;
}
const bodyText = computed(() => {
  const p = props.action.preview || {};
  return sanitizeRichText(p.bodyHtml || p.body || p.content || p.description || p.agenda);
});
const note = computed(() => (props.action.preview as any)?.note || "");

const isUndoable = computed(
  () => props.action.status === "executed" && props.action.result?._undo && !props.action.result?._undone
);
const wasUndone = computed(() => props.action.status === "executed" && props.action.result?._undone);

// A proposal nobody ever answered is `rejected` — the expiry sweep flips it
// rather than adding an `expired` value to the status enum (see
// server/api/ai/actions/expire-stale.post.ts). The human distinction is real
// though: "rejected" says someone looked and said no, and that is not what
// happened. The tag the sweep writes is what tells the two apart.
const wasExpired = computed(() => isAutoExpired(props.action));
const statusLabel = computed(() => {
  if (wasUndone.value) return "undone";
  if (wasExpired.value) return "expired";
  // The stored status stays `rejected`; people read "skipped".
  if (props.action.status === "rejected") return "skipped";
  return props.action.status;
});

// ── Why it was skipped: one optional tap, for ten seconds ───────────────────
const whyPhase = computed(() => skipWhy.phaseOf(props.action.id));
watch(
  () => props.action.status,
  (s) => {
    if (s === "rejected" && !wasExpired.value) skipWhy.ask(props.action.id);
  },
  { immediate: true }
);
const asking = computed(() => props.action.status === "rejected" && whyPhase.value === "asking");
const noted = computed(() => props.action.status === "rejected" && whyPhase.value === "noted");
const whyOrg = useState<string | null>("selectedOrgId", () => null);
async function sayWhy(reason: SkipReason) {
  const id = props.action.id;
  skipWhy.noted(id);
  try {
    await $fetch(`/api/ai/actions/${id}/feedback`, { method: "POST", body: { orgId: whyOrg.value, reason } });
  } catch {
    /* a reason is a nicety: the skip already landed */
  }
}

// ── inline edit (pending only) ──────────────────────────────────────────────
const EDIT_KEYS = ["title", "subject", "body_html", "body", "content", "description", "value", "due_date", "meeting_date", "agenda", "priority", "status"];
const editing = ref(false);
const draft = ref<Record<string, any>>({});
function startEdit() {
  draft.value = { ...(props.action.payload || {}) };
  editing.value = true;
}
const saveEdit = () =>
  editSaving.run(async () => {
    const kept = await Promise.resolve(props.onEdit?.(props.action.id, { ...draft.value })).catch(() => false);
    if (kept !== false) editing.value = false;
  });
const editableFields = computed(() =>
  EDIT_KEYS.filter((k) => props.action.payload && k in (props.action.payload as any))
);
const isLong = (k: string) => ["body_html", "body", "content", "description", "agenda"].includes(k);
const showBody = ref(false);
</script>

<template>
  <div :ref="editSaving.root" class="ios-card t-bg overflow-hidden">
    <div class="flex items-start gap-2.5 p-3">
      <span class="t-icon-chip shrink-0 mt-0.5"><Icon :name="icon" class="w-4 h-4" /></span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-sm font-medium t-text">{{ action.title || action.action_type }}</span>
          <span class="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded" :class="STATUS_STYLE[action.status] || 't-bg-subtle'">
            {{ statusLabel }}
          </span>
          <span v-if="action.outbound" class="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded text-purple-700 bg-purple-100 dark:text-purple-300 dark:bg-purple-500/15" title="Reaches residents or the board — always needs approval">
            outbound
          </span>
        </div>

        <!-- Read view -->
        <template v-if="!editing">
          <AiLetterCard v-if="isLetter" :action="action" />
          <dl v-else-if="previewLines.length" class="mt-1.5 space-y-0.5">
            <div v-for="l in previewLines" :key="l.label" class="flex gap-1.5 text-sm sm:text-xs">
              <dt class="t-text-muted shrink-0">{{ l.label }}:</dt>
              <dd class="t-text min-w-0 break-words">{{ l.value }}</dd>
            </div>
          </dl>
          <div v-if="bodyText && !isLetter" class="mt-1.5">
            <!-- allow-raw-button: a text link under the action summary -->
            <button type="button" class="text-xs text-primary hover:underline" @click="showBody = !showBody">
              {{ showBody ? "Hide" : "Show" }} content
            </button>
            <div v-if="showBody" class="mt-1 rounded-lg t-bg-subtle p-2 text-xs t-text max-h-48 overflow-y-auto whitespace-pre-wrap break-words" v-html="bodyText" />
          </div>
          <p v-if="note && !isLetter" class="mt-1.5 text-[11px] t-text-muted italic">{{ note }}</p>
          <p v-if="action.error_message" class="mt-1.5 text-[11px] text-red-600">{{ action.error_message }}</p>
        </template>

        <!-- Edit view -->
        <div v-else class="mt-2 space-y-2">
          <div v-for="k in editableFields" :key="k" class="space-y-1">
            <Label class="text-[11px] t-text-muted capitalize">{{ k.replace(/_/g, " ") }}</Label>
            <textarea v-if="isLong(k)" v-model="draft[k]" rows="4" class="w-full rounded-lg glass-field p-2 text-xs" />
            <AppInput v-else v-model="draft[k]" class="h-8 text-sm" />
          </div>
        </div>
      </div>
    </div>

    <!-- After the decision: the one next step, or that it is finished. -->
    <AiFollowLine
      v-if="follow && !editing"
      class="px-3 py-2 border-t t-border"
      :follow="follow"
      :busy="busy"
      @follow="(n) => emit('follow', n)"
    />

    <!-- Controls -->
    <div v-if="action.status === 'pending'" class="flex items-center gap-2 px-3 py-2 border-t t-border t-bg-subtle/40">
      <template v-if="!editing">
        <AppButton type="button" size="sm" :saving="showsSaving('approve')" saving-label="Approving…" :disabled="busy" @click="press('approve')">
          <Icon name="lucide:check" class="w-3.5 h-3.5 mr-1" /> Approve
        </AppButton>
        <AppButton type="button" size="sm" variant="ghost" :saving="showsSaving('reject')" saving-label="Skipping…" :disabled="busy" @click="press('reject')">
          Skip
        </AppButton>
        <AppButton v-if="editableFields.length" type="button" size="sm" variant="ghost" class="ml-auto" :disabled="busy" @click="startEdit">
          <Icon name="lucide:pencil" class="w-3.5 h-3.5 mr-1" /> Edit
        </AppButton>
      </template>
      <template v-else>
        <AppButton type="button" size="sm" :saving="editSaving.is()" :disabled="busy" @click="saveEdit">Save changes</AppButton>
        <AppButton type="button" size="sm" variant="ghost" @click="editing = false">Cancel</AppButton>
      </template>
    </div>
    <div v-else-if="asking" class="flex flex-wrap items-center gap-2 px-3 py-2 border-t t-border t-bg-subtle/40" data-testid="skip-why">
      <span class="type-meta">Why?</span>
      <AppButton
        v-for="r in SKIP_REASONS"
        :key="r"
        type="button"
        size="sm"
        variant="outline"
        :data-testid="`skip-why-${r}`"
        @click="sayWhy(r)"
      >
        {{ SKIP_REASON_LABELS[r] }}
      </AppButton>
    </div>
    <p v-else-if="noted" class="px-3 py-2 border-t t-border type-meta" role="status" data-testid="skip-why-noted">
      Noted. The assistant will learn from it.
    </p>
    <div v-else-if="isUndoable" class="flex items-center px-3 py-2 border-t t-border t-bg-subtle/40">
      <AppButton type="button" size="sm" variant="ghost" :saving="showsSaving('undo')" saving-label="Undoing…" :disabled="busy" @click="press('undo')">
        <Icon name="lucide:undo-2" class="w-3.5 h-3.5 mr-1" /> Undo
      </AppButton>
    </div>
  </div>
</template>
