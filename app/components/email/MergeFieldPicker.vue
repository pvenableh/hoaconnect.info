<script setup lang="ts">
/**
 * MergeFieldPicker — the one list of merge tags, built from the shared registry
 * (label + the sample the preview shows). Used for the body, subject, greeting
 * and block builder; the parent decides where a pick goes.
 */
import { MERGE_FIELD_REGISTRY, mergeFieldGroups } from "#core/shared/email/merge-fields";
import { Popover, PopoverTrigger } from "@/components/ui/popover";

withDefaults(defineProps<{ label?: string; compact?: boolean }>(), {
  label: "Insert merge field",
  compact: false,
});
const emit = defineEmits<{ (e: "pick", token: string): void }>();

const open = ref(false);
const groups = mergeFieldGroups();
const sampleFor = (token: string) => MERGE_FIELD_REGISTRY.find((f) => f.key === token)?.sample ?? "";

const pick = (token: string) => {
  emit("pick", token);
  open.value = false;
};
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <AppButton type="button" variant="ghost" size="sm" class="gap-1.5 text-xs" data-testid="merge-field-picker">
        <Icon name="lucide:braces" class="w-3.5 h-3.5" />
        <span v-if="!compact">{{ label }}</span>
        <span v-else class="sr-only">{{ label }}</span>
      </AppButton>
    </PopoverTrigger>
    <!-- The glass panel stays still; the inner list scrolls (see App/AccountMenu.vue). -->
    <AppPopoverContent align="end" class="w-80 overflow-hidden p-0">
      <div class="max-h-96 overflow-y-auto p-3 space-y-3">
        <div v-for="grp in groups" :key="grp.group">
          <p class="text-[10px] uppercase tracking-wide font-semibold t-text-muted mb-1">{{ grp.group }}</p>
          <ul class="space-y-0.5">
            <li v-for="f in grp.fields" :key="f.token">
              <AppButton
                type="button"
                variant="ghost"
                size="sm"
                class="w-full justify-between gap-3 h-auto py-1 font-normal"
                :title="`Insert {{${f.token}}}`"
                @mousedown.prevent
                @click="pick(f.token)"
              >
                <span class="text-sm">{{ f.label }}</span>
                <span class="text-xs t-text-muted truncate">{{ sampleFor(f.token) || "from your org" }}</span>
              </AppButton>
            </li>
          </ul>
        </div>
        <p class="text-[11px] t-text-muted">
          Each recipient sees their own values. Add a fallback with
          <code class="t-bg-subtle px-1 rounded">&#123;&#123;first_name|friend&#125;&#125;</code>.
        </p>
      </div>
    </AppPopoverContent>
  </Popover>
</template>
