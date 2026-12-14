<!--
  SettingsGoverningLaw — "The law your community follows" (docs/spec-fund-routing.md
  §3.3, Decided 11): a row naming the law, and a sheet with the state menu, the
  kind of association and, for Chapter 720, the turnover question. Saving writes
  the state, kind and statute in one route call, so nobody is asked twice.
-->
<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import {
  KIND_LABELS,
  LAW_KINDS,
  US_STATES,
  fieldsToPicker,
  lawLabel,
  lawOf,
  lawTurnsOn,
  pickerToFields,
  type LawFields,
  type LawKind,
} from "#core/shared/law/governing-law";

const props = defineProps<{ organization: HoaOrganization }>();
const emit = defineEmits<{ updated: [organization: HoaOrganization] }>();

const { data: law } = useGoverningLaw(() => props.organization.id);

const FL_CHAPTER: Record<LawKind, string> = { condominium: "Chapter 718", hoa: "Chapter 720", coop: "Chapter 719 (no rules applied yet)" };

const fields = computed<LawFields>(() => law.value ?? {});
const shown = computed(() => lawOf(fields.value));
const rowTitle = computed(() => (law.value ? lawLabel(shown.value.law, fields.value) : "Loading…"));
const rowMeta = computed(() => {
  if (!law.value) return "";
  if (!shown.value.law) return "Not set yet";
  if (shown.value.derived) return "Not confirmed yet. Open it and save.";
  return lawTurnsOn(shown.value.law).noRulesLine ?? "Decides the reserve money and late fee rules";
});

const open = ref(false);
const saving = ref(false);
const form = reactive({ state: "", kind: "" as LawKind | "", turnedOver: null as boolean | null });
const initial = () => {
  const p = fieldsToPicker(fields.value);
  return { state: p.state ?? "", kind: p.kind ?? ("" as const), turnedOver: p.turnedOver };
};
function edit() {
  if (!law.value) return;
  Object.assign(form, initial());
  open.value = true;
}

const picked = computed(() => pickerToFields({ state: form.state, kind: form.kind, turnedOver: form.turnedOver }));
const rules = computed(() => lawTurnsOn(picked.value.ok ? picked.value.fields.governing_law : null));
const dirty = computed(() => open.value && JSON.stringify({ ...form }) !== JSON.stringify(initial()));
// An unconfirmed law can be saved as it stands.
const canSave = computed(() => picked.value.ok && (dirty.value || shown.value.derived || !shown.value.law));
useUnsavedWork().guardUnsaved(dirty);

async function save() {
  if (!canSave.value || saving.value) return;
  saving.value = true;
  try {
    const saved = await $fetch<LawFields>("/api/org/settings/governing-law", {
      method: "PATCH",
      body: {
        orgId: props.organization.id,
        state: form.state,
        kind: form.kind,
        ...(rules.value.asksTurnedOver ? { turnedOver: form.turnedOver } : {}),
      },
    });
    law.value = saved;
    open.value = false;
    emit("updated", { ...props.organization, ...saved } as HoaOrganization);
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Could not save the law");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="space-y-2" aria-labelledby="org-general-law">
    <h2 id="org-general-law" class="type-meta px-4">The law your community follows</h2>
    <AppGroupedList as="ul">
      <li><AppGroupedRow button icon="lucide:scale" :title="rowTitle" :meta="rowMeta" data-testid="org-row-law" @click="edit" /></li>
    </AppGroupedList>

    <AppBottomSheet v-model:open="open" title="The law your community follows" size="sm">
      <form id="governing-law-form" class="space-y-4" novalidate data-testid="governing-law-form" @submit.prevent="save">
        <div class="space-y-1.5">
          <Label for="law-state">State</Label>
          <select id="law-state" v-model="form.state" class="governing-law__select" :disabled="saving">
            <option value="" disabled>Pick a state</option>
            <option v-for="s in US_STATES" :key="s.code" :value="s.code">{{ s.name }}</option>
          </select>
        </div>
        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Kind</legend>
          <label v-for="k in LAW_KINDS" :key="k" class="flex items-center gap-3 text-sm cursor-pointer">
            <input v-model="form.kind" type="radio" name="law-kind" :value="k" :disabled="saving" />
            <span>{{ KIND_LABELS[k] }}<template v-if="form.state === 'FL'">: {{ FL_CHAPTER[k] }}</template></span>
          </label>
        </fieldset>
        <fieldset v-if="rules.asksTurnedOver" class="space-y-2" data-testid="law-turned-over">
          <legend class="text-sm font-medium">Has the developer turned over control?</legend>
          <label class="flex items-center gap-3 text-sm cursor-pointer">
            <input v-model="form.turnedOver" type="radio" name="law-turned-over" :value="true" :disabled="saving" />
            <span>Yes</span>
          </label>
          <label class="flex items-center gap-3 text-sm cursor-pointer">
            <input v-model="form.turnedOver" type="radio" name="law-turned-over" :value="false" :disabled="saving" />
            <span>No</span>
          </label>
        </fieldset>
        <p v-if="picked.ok && rules.noRulesLine" class="text-sm">{{ rules.noRulesLine }}</p>
        <p class="type-meta">
          This decides which state rules HOA Connect follows for reserve money and late fees. It is not legal advice: check your declaration.
        </p>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" form="governing-law-form" :disabled="saving || !canSave" data-testid="governing-law-save">
          {{ saving ? "Saving..." : "Save" }}
        </AppButton>
      </template>
    </AppBottomSheet>
  </section>
</template>

<style scoped>
.governing-law__select {
  display: flex;
  height: 2.5rem;
  width: 100%;
  border-radius: var(--radius-md, 0.5rem);
  border: 1px solid var(--theme-border-primary);
  background: transparent;
  padding: 0 0.75rem;
  font: inherit;
  color: inherit;
}
</style>
