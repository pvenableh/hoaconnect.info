<script setup lang="ts">
/**
 * Account › Assistant › How it talks (docs/plan-ai-companion.md §3.8 rule 2).
 *
 * Two dials for the staff assistant: warmth (Direct · Plain · Warm) and length
 * (Short · Full). They are stored on the person's own app_prefs
 * (`assistant.warmth`, `assistant.depth`) and the server reads them for each
 * turn; a choice changes tone and length only. Plain and Full are what the
 * assistant does today, so choosing them stores nothing.
 *
 * This component is the "Assistant" section of the account page: later
 * packages (what it remembers, what it has learned) add their rows to the same
 * list, below this one. Shown only to people who may use the assistant.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { DEFAULT_DEPTH, DEFAULT_WARMTH, isDepth, isWarmth, type Depth, type Warmth } from "#core/shared/ai/manner";
import type { AppPrefs } from "#core/shared/nav/app-prefs";

const { can } = useAiAccess();
const account = useAccountAppPrefs();
const { user: authUser } = useDirectusAuth();
onMounted(() => account.load((authUser.value as { id?: string } | null)?.id ?? null));

const WARMTH_ITEMS: { value: Warmth; label: string }[] = [
  { value: "direct", label: "Direct" },
  { value: "plain", label: "Plain" },
  { value: "warm", label: "Warm" },
];
const DEPTH_ITEMS: { value: Depth; label: string }[] = [
  { value: "short", label: "Short" },
  { value: "full", label: "Full" },
];
const WARMTH_HINT: Record<Warmth, string> = {
  direct: "No warm-up. The answer first, then the step.",
  plain: "The assistant's usual, neighborly voice.",
  warm: "Kinder and more encouraging, and it acknowledges the work before raising a concern.",
};
const DEPTH_HINT: Record<Depth, string> = {
  short: "Straight to the answer, in a few short paragraphs at most.",
  full: "The usual length.",
};

const saved = computed(() => ({
  warmth: isWarmth(account.prefs.value?.assistant?.warmth) ? account.prefs.value!.assistant!.warmth! : DEFAULT_WARMTH,
  depth: isDepth(account.prefs.value?.assistant?.depth) ? account.prefs.value!.assistant!.depth! : DEFAULT_DEPTH,
}));
const summary = computed(() => `${WARMTH_ITEMS.find((i) => i.value === saved.value.warmth)?.label} · ${DEPTH_ITEMS.find((i) => i.value === saved.value.depth)?.label}`);

const open = ref(false);
const form = ref<{ warmth: Warmth; depth: Depth }>({ ...saved.value });
// The sheet starts from what is on file each time it opens.
const openSheet = () => {
  form.value = { ...saved.value };
  open.value = true;
};

const saving = useSaving();
const save = () =>
  saving.run(async () => {
    try {
      const res = await $fetch<{ prefs?: AppPrefs }>("/api/user/app-prefs", {
        method: "PATCH",
        body: { assistant: { warmth: form.value.warmth, depth: form.value.depth } },
      });
      // The shared copy is what the rest of the app reads from.
      if (res?.prefs) account.prefs.value = res.prefs;
      toast.success("How it talks saved");
      open.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save that. Try again."));
    }
  });
</script>

<template>
  <section v-if="can('assistant')" class="space-y-2" aria-labelledby="account-assistant" data-testid="account-assistant">
    <h2 id="account-assistant" class="type-meta px-4">Assistant</h2>
    <AppGroupedList as="ul">
      <li>
        <AppGroupedRow button icon="lucide:message-circle" title="How it talks" :meta="summary" data-testid="account-row-manner" @click="openSheet" />
      </li>
      <!-- Memory and lessons add their rows here. -->
    </AppGroupedList>

    <AppBottomSheet :open="open" title="How it talks" description="Tone and length for the assistant's replies. It never changes what it has to tell you." size="sm" @update:open="(v: boolean) => !v && (open = false)">
      <div :ref="saving.root" class="space-y-6">
        <div class="space-y-2">
          <p id="manner-warmth" class="type-label">Tone</p>
          <AppSegmentedControl :model-value="form.warmth" :items="WARMTH_ITEMS" fill label="Tone" @update:model-value="(v: string) => isWarmth(v) && (form.warmth = v)" />
          <p class="type-meta">{{ WARMTH_HINT[form.warmth] }}</p>
        </div>
        <div class="space-y-2">
          <p id="manner-depth" class="type-label">Length</p>
          <AppSegmentedControl :model-value="form.depth" :items="DEPTH_ITEMS" fill label="Length" @update:model-value="(v: string) => isDepth(v) && (form.depth = v)" />
          <p class="type-meta">{{ DEPTH_HINT[form.depth] }}</p>
        </div>
      </div>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="open = false">Cancel</AppButton>
        <AppButton type="button" :saving="saving.is()" data-testid="account-manner-save" @click="save">Save</AppButton>
      </template>
    </AppBottomSheet>
  </section>
</template>
