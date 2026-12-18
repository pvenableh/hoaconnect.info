<!--
  ModulesForm — Setup › Features (docs/spec-calm-shell.md 6, P3c).

  One row per switch, grouped. There is no Save button: each switch saves on its
  own through PATCH /api/hoa/modules/:key, which merges that one key on the
  server and answers with the whole map. A feature the operator has locked
  shows the reason and a disabled switch; a child of the Assistant is indented,
  and dimmed while the Assistant is off or locked (its own choice is kept and
  comes back when the parent does).
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import FinanceLevelPicker from "~/components/Finance/LevelPicker.vue";
import SettingsAiAccess from "~/components/Settings/AiAccess.vue";
import { featureState } from "#core/shared/features/feature-state";
import { financeLevelOf, isFinanceFeature, isFloorFeature, levelIncludes, levelLabel } from "#core/shared/finance/levels";

const props = defineProps<{ organization: HoaOrganization }>();
const emit = defineEmits<{ updated: [organization: HoaOrganization] }>();

// The catalogue lives in useModules (auto-imported) so this page and the Setup
// health strip count against the same list.
const GROUPS = MODULE_GROUPS;

const modules = ref<Record<string, unknown>>({ ...(((props.organization as any).modules ?? {}) as Record<string, unknown>) });
const locks = ref<Record<string, { reason: string }>>({});
const saving = useSaving({ rows: true });
/** What the page shows: a switch still saving keeps the value pressed, whatever another switch's reply or a reread says. */
const shown = computed(() => ({
  ...modules.value,
  ...Object.fromEntries(
    GROUPS.flatMap((g) => g.modules)
      .filter((m) => saving.is(m.key))
      .map((m) => [m.key, saving.choice(m.key, modules.value[m.key])])
  ),
}));

watch(
  () => (props.organization as any).modules,
  (m) => (modules.value = { ...((m ?? {}) as Record<string, unknown>) })
);

async function loadLocks() {
  try {
    const r = await $fetch<{ modules: Record<string, unknown>; locks: Record<string, { reason: string }> }>("/api/hoa/features", {
      query: { orgId: props.organization.id },
    });
    locks.value = r.locks ?? {};
    modules.value = { ...modules.value, ...(r.modules ?? {}) };
  } catch {
    /* the switches still work; a lock is then found when one is refused */
  }
}
onMounted(loadLocks);

const stateOf = (key: string) => featureState({ modules: shown.value, feature_locks: locks.value }, key);
const isLocked = (key: string) => stateOf(key).state === "locked";
/** The switch shows the feature's own stored choice; a lock reads as off. */
const checked = (key: string) => !isLocked(key) && shown.value[key] !== false;
const dimmed = (key: string) => {
  const s = stateOf(key);
  return s.state !== "on" && !!(s as { via?: string }).via;
};
const lockReason = (key: string) => {
  const s = stateOf(key);
  return s.state === "locked" ? s.reason || "Not available for this community." : "";
};

// The finance level is a ceiling: a toggle above it stays as set but does nothing.
const level = computed(() => financeLevelOf(modules.value));
const aboveLevel = (key: string) => isFinanceFeature(key) && !levelIncludes(level.value, key);
/** Every level includes it, so it has no switch of its own (the level is its switch). */
const alwaysIncluded = (key: string) => isFloorFeature(key) && !isLocked(key);
const onLevelChanged = (next: Record<string, unknown>) => {
  modules.value = { ...next };
  emit("updated", { ...props.organization, modules: next } as HoaOrganization);
};

const { reload: reloadAiAccess } = useAiAccess();

async function toggle(key: string, enabled: boolean) {
  if (isLocked(key)) return;
  await saving.run(key, async () => {
    try {
      const r = await $fetch<{ modules: Record<string, unknown> }>(`/api/hoa/modules/${key}`, {
        method: "PATCH",
        body: { orgId: props.organization.id, enabled },
      });
      modules.value = { ...r.modules };
      emit("updated", { ...props.organization, modules: r.modules } as HoaOrganization);
      // Turning an assistant switch on changes who may use what.
      if (key.startsWith("ai")) void reloadAiAccess();
    } catch (e: any) {
      if (e?.data?.data?.state === "locked" || e?.statusCode === 403) await loadLocks();
      toast.error(e?.data?.data?.reason || failureReason(e, "Could not save that switch"));
    }
  }, { choice: enabled });
}
</script>

<template>
  <!-- The settings shape (docs/plan-ux-rollout.md W12.1, 2.9 Settings): each
       group is a headed grouped inset list, every switch inline in its row. -->
  <div class="space-y-6 max-w-2xl" data-testid="modules-settings">
    <section
      v-for="(group, gi) in GROUPS"
      :key="group.label"
      class="space-y-2"
      :aria-labelledby="`modules-group-${gi}`"
    >
      <div class="px-4">
        <h2 :id="`modules-group-${gi}`" class="type-meta">{{ group.label }}</h2>
      </div>
      <AppGroupedList as="ul">
        <!-- Money: the finance level is a ceiling over the switches below (docs/spec-finance-levels.md §6). -->
        <li v-if="group.label === 'Money'" class="modules-form__row">
          <FinanceLevelPicker
            :org-id="organization.id"
            :modules="modules"
            @changed="onLevelChanged"
          />
        </li>
        <li v-for="mod in group.modules" :key="mod.key" class="modules-form__row">
          <div
            :data-feature-row="mod.key"
            class="flex items-center justify-between gap-3"
            :class="[mod.parent ? 'pl-6' : '', dimmed(mod.key) ? 'opacity-60' : '']"
          >
            <div class="min-w-0 space-y-0.5">
              <Label :for="alwaysIncluded(mod.key) ? undefined : `feature-${mod.key}`" class="type-card">{{ mod.label }}</Label>
              <p class="type-meta">{{ mod.description }}</p>
              <p v-if="isLocked(mod.key)" class="text-xs text-warning" data-feature-locked>
                Locked by HOA Connect: {{ lockReason(mod.key) }}
              </p>
              <p v-else-if="dimmed(mod.key)" class="type-meta">Off while {{ GROUPS.flatMap((g) => g.modules).find((m) => m.key === mod.parent)?.label ?? "its parent" }} is off.</p>
              <p v-if="aboveLevel(mod.key)" class="text-xs text-warning">Not part of the {{ levelLabel(level) }} level.</p>
            </div>
            <span v-if="alwaysIncluded(mod.key)" class="type-meta shrink-0" data-feature-included>Included in every level</span>
            <AppSwitch
              v-else
              :id="`feature-${mod.key}`"
              :model-value="checked(mod.key)"
              :disabled="isLocked(mod.key) || saving.is(mod.key)"
              :aria-label="mod.label"
              @update:model-value="(v: boolean) => toggle(mod.key, v)"
            />
          </div>
          <!-- Who a new board meeting is open to (docs/spec-meeting-audience.md). -->
          <SettingsMeetingAudienceDefault
            v-if="mod.key === 'meetings' && stateOf('meetings').state === 'on'"
            class="mt-3"
            :org-id="organization.id"
            @changed="onLevelChanged"
          />
        </li>
      </AppGroupedList>
      <p class="type-meta px-4">{{ group.description }}</p>
      <!-- Who may use each AI surface (docs/plan-ai-access.md §4 P3). -->
      <SettingsAiAccess
        v-if="group.label === 'Assistant'"
        class="pt-4"
        :org-id="organization.id"
        :modules="shown"
        :locks="locks"
      />
    </section>
  </div>
</template>

<style scoped>
.modules-form__row {
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
</style>
