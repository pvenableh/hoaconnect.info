<script setup lang="ts">
/**
 * Account › Assistant › Lessons from your decisions (docs/plan-ai-companion.md §3.3).
 *
 * What the assistant has noticed from this person's own skips and edits, as
 * plain sentences, each with Forget. Computed by rule with no model, so reading
 * and forgetting cost nothing. A person sees and forgets only their own; a
 * forgotten lesson stays out of the assistant's next turn. Shown only to people
 * who may use the assistant.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

interface LessonRow {
  id: string;
  text: string;
}

const { can } = useAiAccess();
const orgId = useState<string | null>("selectedOrgId", () => null);
const lessons = ref<LessonRow[]>([]);
const loaded = ref(false);
const saving = useSaving({ rows: true });

async function load() {
  if (!orgId.value) return;
  try {
    const res = await $fetch<{ lessons: LessonRow[] }>("/api/ai/lessons", { query: { orgId: orgId.value } });
    lessons.value = res.lessons ?? [];
  } catch {
    // A 403 or a failed read is an empty list, never an error toast.
    lessons.value = [];
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

const forget = (lesson: LessonRow) =>
  saving.run(lesson.id, async () => {
    try {
      await $fetch(`/api/ai/lessons/${encodeURIComponent(lesson.id)}`, { method: "DELETE", query: { orgId: orgId.value } });
      lessons.value = lessons.value.filter((l) => l.id !== lesson.id);
      toast.success("Forgotten");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't forget that. Try again."));
    }
  }, { button: "forget" });
</script>

<template>
  <section v-if="can('assistant') && loaded" class="space-y-2" aria-labelledby="account-lessons" data-testid="account-lessons">
    <h2 id="account-lessons" class="type-meta px-4">Lessons from your decisions</h2>
    <div :ref="saving.root">
      <AppGroupedList
        as="ul"
        :empty="!lessons.length"
        empty-icon="lucide:graduation-cap"
        empty-title="Nothing yet"
        empty-description="When you skip or change the same kind of proposal a few times, the assistant notes it here."
      >
        <li v-for="lesson in lessons" :key="lesson.id" class="flex items-center gap-3 px-4 py-3" data-lesson>
          <span class="type-card min-w-0 flex-1">{{ lesson.text }}</span>
          <AppButton
            type="button"
            variant="ghost"
            size="sm"
            :disabled="saving.is(lesson.id)"
            :saving="saving.is(lesson.id, 'forget')"
            saving-label="Forgetting…"
            :aria-label="`Forget: ${lesson.text}`"
            data-forget
            @click="forget(lesson)"
          >
            Forget
          </AppButton>
        </li>
      </AppGroupedList>
    </div>
  </section>
</template>
