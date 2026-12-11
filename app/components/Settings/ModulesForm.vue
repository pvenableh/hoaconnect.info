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
  <div class="space-y-6">
    <AppCard v-for="group in GROUPS" :key="group.label">
      <div class="p-6 space-y-1.5">
        <CardTitle>{{ group.label }}</CardTitle>
        <CardDescription>{{ group.description }}</CardDescription>
      </div>
      <CardContent>
        <!-- Money: the finance level is a ceiling over the switches below (docs/spec-finance-levels.md §6). -->
        <FinanceLevelPicker
          v-if="group.label === 'Money'"
          class="mb-4 pb-4 border-b"
          :org-id="organization.id"
          :modules="modules"
          @changed="onLevelChanged"
        />
        <div class="divide-y">
          <div v-for="mod in group.modules" :key="mod.key" class="py-3 first:pt-0 last:pb-0">
          <div
            :data-feature-row="mod.key"
            class="flex items-center justify-between"
            :class="[mod.parent ? 'pl-6' : '', dimmed(mod.key) ? 'opacity-60' : '']"
          >
            <div class="space-y-0.5 pr-4">
              <Label :for="`feature-${mod.key}`">{{ mod.label }}</Label>
              <p class="text-sm text-muted-foreground">{{ mod.description }}</p>
              <p v-if="isLocked(mod.key)" class="text-xs text-warning" data-feature-locked>
                Locked by HOA Connect: {{ lockReason(mod.key) }}
              </p>
              <p v-else-if="dimmed(mod.key)" class="text-xs text-muted-foreground">Off while {{ GROUPS.flatMap((g) => g.modules).find((m) => m.key === mod.parent)?.label ?? "its parent" }} is off.</p>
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
          </div>
        </div>
      </CardContent>
    </AppCard>
  </div>
</template>
