<!--
  LawPresetSuggestion — the late fees card's one-time offer of the preset the
  community's law names (docs/spec-fund-routing.md §3.2, D-178). Offered once per
  law: showing it records that. It never applies anything itself; "Review"
  opens the preset sheet, where an admin decides.
-->
<script setup lang="ts">
import { PRESET_NAMES, type CollectionPreset } from "#core/shared/billing/collection-rules";
import { presetSuggestionFor, rulesLawOf } from "#core/shared/law/governing-law";

const props = defineProps<{ orgId: string; current: string | null | undefined; ready: boolean }>();
const emit = defineEmits<{ review: [preset: CollectionPreset] }>();

const { data: law } = useGoverningLaw(() => props.orgId);

// Held for this visit once found: recording it as shown must not hide it.
const offered = ref<CollectionPreset | null>(null);
watch(
  [law, () => props.current, () => props.ready],
  () => {
    if (offered.value || !props.ready || !law.value) return;
    const preset = presetSuggestionFor({ ...law.value, collection_rules_preset: props.current });
    if (!preset) return;
    offered.value = preset;
    $fetch("/api/org/settings/governing-law", {
      method: "PATCH",
      body: { orgId: props.orgId, suggestionSeen: rulesLawOf(law.value) },
    }).catch(() => {});
  },
  { immediate: true },
);
const visible = computed(() => offered.value && offered.value !== props.current);
</script>

<template>
  <div v-if="visible" class="ios-card p-4 space-y-2" data-testid="law-preset-suggestion">
    <p class="text-sm">Your community follows {{ PRESET_NAMES[offered!] }} law. Florida's late fee and interest rules can be filled in for you.</p>
    <AppButton type="button" variant="outline" size="sm" data-testid="law-preset-review" @click="emit('review', offered!)">
      Use {{ PRESET_NAMES[offered!] }} rules
    </AppButton>
  </div>
</template>
