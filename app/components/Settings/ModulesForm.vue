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
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import FinanceLevelPicker from "~/components/Finance/LevelPicker.vue";
import SettingsAiAccess from "~/components/Settings/AiAccess.vue";
import { featureState } from "#core/shared/features/feature-state";
import { financeLevelOf, isFinanceFeature, levelIncludes, levelLabel } from "#core/shared/finance/levels";

const props = defineProps<{ organization: HoaOrganization }>();
const emit = defineEmits<{ updated: [organization: HoaOrganization] }>();

// The catalogue lives in useModules (auto-imported) so this page and the Setup
// health strip count against the same list.
const GROUPS = MODULE_GROUPS;

const modules = ref<Record<string, unknown>>({ ...(((props.organization as any).modules ?? {}) as Record<string, unknown>) });
const locks = ref<Record<string, { reason: string }>>({});
const busy = ref<Record<string, boolean>>({});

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

const stateOf = (key: string) => featureState({ modules: modules.value, feature_locks: locks.value }, key);
const isLocked = (key: string) => stateOf(key).state === "locked";
/** The switch shows the feature's own stored choice; a lock reads as off. */
const checked = (key: string) => !isLocked(key) && modules.value[key] !== false;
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
const onLevelChanged = (next: Record<string, unknown>) => {
  modules.value = { ...next };
  emit("updated", { ...props.organization, modules: next } as HoaOrganization);
};

const { reload: reloadAiAccess } = useAiAccess();

async function toggle(key: string, enabled: boolean) {
  if (busy.value[key] || isLocked(key)) return;
  const before = modules.value[key];
  busy.value = { ...busy.value, [key]: true };
  modules.value = { ...modules.value, [key]: enabled };
  try {
    const r = await $fetch<{ modules: Record<string, unknown> }>(`/api/hoa/modules/${key}`, {
      method: "PATCH",
      body: { orgId: props.organization.id, enabled },
    });
    // Another switch still saving keeps the value it shows until its own reply.
    const pending = Object.fromEntries(
      Object.keys(busy.value)
        .filter((k) => k !== key && busy.value[k])
        .map((k) => [k, modules.value[k]])
    );
    modules.value = { ...r.modules, ...pending };
    emit("updated", { ...props.organization, modules: r.modules } as HoaOrganization);
    // Turning an assistant switch on changes who may use what.
    if (key.startsWith("ai")) void reloadAiAccess();
  } catch (e: any) {
    modules.value = { ...modules.value, [key]: before };
    if (e?.data?.data?.state === "locked" || e?.statusCode === 403) await loadLocks();
    toast.error(e?.data?.data?.reason || e?.data?.message || e?.message || "Could not save that switch");
  } finally {
    busy.value = { ...busy.value, [key]: false };
  }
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
              <Label :for="`feature-${mod.key}`" class="type-card">{{ mod.label }}</Label>
              <p class="type-meta">{{ mod.description }}</p>
              <p v-if="isLocked(mod.key)" class="text-xs text-warning" data-feature-locked>
                Locked by HOA Connect: {{ lockReason(mod.key) }}
              </p>
              <p v-else-if="dimmed(mod.key)" class="type-meta">Off while {{ GROUPS.flatMap((g) => g.modules).find((m) => m.key === mod.parent)?.label ?? "its parent" }} is off.</p>
              <p v-if="aboveLevel(mod.key)" class="text-xs text-warning">Not part of the {{ levelLabel(level) }} level.</p>
            </div>
            <AppSwitch
              :id="`feature-${mod.key}`"
              :model-value="checked(mod.key)"
              :disabled="isLocked(mod.key) || busy[mod.key]"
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
        :modules="modules"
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
