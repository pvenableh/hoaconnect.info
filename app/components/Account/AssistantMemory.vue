<script setup lang="ts">
/**
 * Account › Assistant › What the assistant remembers (docs/plan-ai-companion.md §3.2).
 *
 * The board's memories and this person's own, in two grouped lists, with Forget on
 * each row the person may forget. The person's own switch is here; the community's
 * is in Setup > Features. Off means the assistant reads and saves nothing, but the
 * lists and Forget keep working, so people can always clear what is stored. A
 * memory the assistant learned on its own and nobody has looked at yet is marked
 * "Learned overnight". Shown only to people who may use the assistant.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { MemoryItem } from "#core/app/composables/useAiMemory";

const { can } = useAiAccess();
const orgId = useState<string | null>("selectedOrgId", () => null);
const memory = useAiMemory(orgId);
const saving = useSaving({ rows: true });

onMounted(memory.load);
watch(orgId, memory.load);

const learnedOvernight = (m: MemoryItem) => (m.learnedVia === "recap" || m.learnedVia === "nightly") && !m.reviewedAt;
const meta = (m: MemoryItem) =>
  [m.aboutLabel ? `About ${m.aboutLabel}` : "", m.taughtBy && m.scope === "board" ? `Taught by ${m.taughtBy}` : ""].filter(Boolean).join(" · ");

const offReason = computed(() => {
  if (!memory.switches.value.community) return "Memory is off for your community. The assistant isn't reading or saving anything.";
  if (!memory.switches.value.person) return "You turned memory off for yourself. The assistant isn't reading or saving anything for you.";
  return "";
});

const forget = (m: MemoryItem) =>
  saving.run(m.id, async () => {
    try {
      await memory.forget(m.id);
      toast.success("Forgotten");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't forget that. Try again."));
    }
  }, { button: "forget" });

const setPerson = (on: boolean) =>
  saving.run("person-switch", async () => {
    try {
      await memory.setSwitch({ person: on });
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save that. Try again."));
    }
  });
</script>

<template>
  <section v-if="can('assistant') && memory.loaded.value" class="space-y-3" aria-labelledby="account-memory" data-testid="account-memory">
    <div class="px-4 space-y-0.5">
      <h2 id="account-memory" class="type-meta">What the assistant remembers</h2>
      <p class="type-meta">Notes it keeps from your conversations so you don't repeat yourself. It never keeps notes about a resident, and never passwords or account numbers.</p>
    </div>

    <div :ref="saving.root" class="space-y-3">
      <AppGroupedList>
        <div class="flex items-center justify-between gap-3 px-4 py-3" data-memory-switch>
          <div class="min-w-0 space-y-0.5">
            <p id="memory-person-switch" class="type-card">Remember things for me</p>
            <p class="type-meta">Turn this off and the assistant neither reads nor saves memories in your conversations.</p>
          </div>
          <AppSwitch
            :model-value="memory.switches.value.person"
            :disabled="saving.is('person-switch')"
            aria-labelledby="memory-person-switch"
            @update:model-value="setPerson"
          />
        </div>
      </AppGroupedList>
      <p v-if="offReason" class="type-meta px-4" role="status" data-memory-off>{{ offReason }} What is listed below is still here, and you can forget any of it.</p>

      <div class="space-y-1.5" data-memory-group="board">
        <p class="type-micro px-4">The board's</p>
        <AppGroupedList
          as="ul"
          :empty="!memory.board.value.length"
          empty-icon="lucide:bookmark"
          empty-title="Nothing yet"
          empty-description="Ask the assistant to remember something for the board and it appears here."
        >
          <li v-for="m in memory.board.value" :key="m.id" class="flex items-center gap-3 px-4 py-3" data-memory :data-scope="m.scope">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="type-card">{{ m.text }}</p>
              <p v-if="meta(m) || learnedOvernight(m)" class="type-meta">
                <span v-if="learnedOvernight(m)" class="font-medium" data-learned-overnight>Learned overnight</span><template v-if="learnedOvernight(m) && meta(m)"> · </template>{{ meta(m) }}
              </p>
            </div>
            <AppButton
              v-if="m.canForget"
              type="button"
              variant="ghost"
              size="sm"
              :disabled="saving.is(m.id)"
              :saving="saving.is(m.id, 'forget')"
              saving-label="Forgetting…"
              :aria-label="`Forget: ${m.text}`"
              data-forget
              @click="forget(m)"
            >
              Forget
            </AppButton>
          </li>
        </AppGroupedList>
        <p v-if="memory.managementReads.value" class="type-meta px-4" data-memory-management>
          Everyone who can use the assistant reads these, including property management.
        </p>
        <p v-else class="type-meta px-4">Everyone who can use the assistant reads these.</p>
      </div>

      <div class="space-y-1.5" data-memory-group="mine">
        <p class="type-micro px-4">Yours</p>
        <AppGroupedList
          as="ul"
          :empty="!memory.mine.value.length"
          empty-icon="lucide:bookmark"
          empty-title="Nothing yet"
          empty-description="Only you see these. Tell the assistant to remember something just for you."
        >
          <li v-for="m in memory.mine.value" :key="m.id" class="flex items-center gap-3 px-4 py-3" data-memory :data-scope="m.scope">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="type-card">{{ m.text }}</p>
              <p v-if="meta(m) || learnedOvernight(m)" class="type-meta">
                <span v-if="learnedOvernight(m)" class="font-medium" data-learned-overnight>Learned overnight</span><template v-if="learnedOvernight(m) && meta(m)"> · </template>{{ meta(m) }}
              </p>
            </div>
            <AppButton
              v-if="m.canForget"
              type="button"
              variant="ghost"
              size="sm"
              :disabled="saving.is(m.id)"
              :saving="saving.is(m.id, 'forget')"
              saving-label="Forgetting…"
              :aria-label="`Forget: ${m.text}`"
              data-forget
              @click="forget(m)"
            >
              Forget
            </AppButton>
          </li>
        </AppGroupedList>
      </div>
    </div>
  </section>
</template>
