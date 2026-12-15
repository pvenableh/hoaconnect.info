<!--
  MembersAiAccessSheet — one person's override (docs/plan-ai-access.md §4 P3):
  Default (follow the groups), Allow or Deny, for everything or one surface.
  Only the surfaces their role can hold and the community has on are offered;
  nothing here can raise someone past their role. Saves through
  PATCH /api/org/members/:id/ai-access. Not offered for an admin.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import MembersAiAccessLines from "~/components/Members/AiAccessLines.vue";
import { AI_SURFACE_FEATURE, surfacesForRole, type AiOrg, type AiOverride, type AiSurface } from "#core/shared/ai/access";
import { AI_SURFACE_LABELS, overrideToSave, type AiPerson } from "#core/shared/ai/people";
import { featureState } from "#core/shared/features/feature-state";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; org: AiOrg; person: AiPerson | null }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ saved: [person: AiPerson] }>();

type Key = "*" | AiSurface;
const CHOICES = [
  { value: "default", label: "Default" },
  { value: "allow", label: "Allow" },
  { value: "deny", label: "Deny" },
];

const choices = ref<AiOverride>({});
const saving = useSaving();
watch(
  () => [open.value, props.person?.id],
  () => {
    if (open.value) choices.value = { ...(props.person?.override ?? {}) };
  },
  { immediate: true },
);

const rows = computed<{ key: Key; label: string }[]>(() => {
  const person = props.person;
  if (!person) return [];
  const on = surfacesForRole(person.who).filter((s) => featureState(props.org, AI_SURFACE_FEATURE[s]).state === "on");
  if (!on.length) return [];
  return [{ key: "*", label: "Everything" }, ...on.map((s) => ({ key: s, label: AI_SURFACE_LABELS[s].label }))];
});

const draft = computed(() => (props.person ? overrideToSave(props.person, choices.value) : {}));
const preview = computed<AiPerson | null>(() => (props.person ? { ...props.person, override: draft.value } : null));
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(overrideToSave(props.person!, props.person?.override ?? {})));

function choose(key: Key, value: string) {
  const next = { ...choices.value };
  if (value === "allow" || value === "deny") next[key] = value;
  else delete next[key];
  choices.value = next;
}

async function save() {
  const person = props.person;
  if (!person) return;
  await saving.run(async () => {
    try {
      const r = await $fetch<{ person: AiPerson }>(`/api/org/members/${person.id}/ai-access`, {
        method: "PATCH",
        body: { orgId: props.orgId, override: Object.keys(draft.value).length ? draft.value : null },
      });
      emit("saved", r.person);
      toast.success(`Saved for ${person.name}`);
      open.value = false;
    } catch (e: any) {
      toast.error(failureReason(e, "Could not save that choice"));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="person ? `Assistant access: ${person.name}` : 'Assistant access'" size="md" :dirty="!!person && dirty">
    <div v-if="person && preview" :ref="saving.root" class="grid gap-4 py-2" data-testid="ai-access-sheet">
      <p v-if="!rows.length" class="type-meta">There is nothing to change: the assistant is off, or their role can't use it.</p>
      <template v-else>
        <p class="type-meta">Default follows the groups chosen for each feature. Deny beats Allow.</p>
        <div v-for="row in rows" :key="row.key" class="flex flex-wrap items-center justify-between gap-2" :data-override-row="row.key">
          <p class="type-card">{{ row.label }}</p>
          <AppSegmentedControl
            :model-value="choices[row.key] ?? 'default'"
            :items="CHOICES"
            size="sm"
            :label="`${row.label} for ${person.name}`"
            @update:model-value="(v: string) => choose(row.key, v)"
          />
        </div>
      </template>
      <MembersAiAccessLines :org="org" :person="preview" />
    </div>
    <template #footer>
      <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
      <AppButton type="button" :saving="saving.is()" :disabled="!rows.length" data-testid="ai-access-save" @click="save">Save</AppButton>
    </template>
  </AppBottomSheet>
</template>
