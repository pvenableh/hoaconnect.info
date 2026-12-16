<script setup lang="ts">
// The one way to choose an icon in the builders: a button showing the icon, and
// a searchable grid in a popover (a bottom sheet on phones). Emits `lucide:x`,
// or "" for none. `text` is the item's own words, for the suggestions.
import { iconLabel, iconSrc } from "#core/shared/landing/icons";
import { Popover, PopoverTrigger } from "@/components/ui/popover";

const props = withDefaults(defineProps<{ text?: string; label?: string }>(), { text: "", label: "Icon" });
const model = defineModel<string | null>();

const open = ref(false);
const { isCompact } = useWidthClass();

const src = computed(() => iconSrc(model.value));
const name = computed(() => `${props.label}: ${iconLabel(model.value)}`);

function pick(value: string) {
  model.value = value;
  open.value = false;
}
</script>

<template>
  <Popover :open="open && !isCompact" @update:open="open = $event">
    <PopoverTrigger as-child>
      <AppButton
        type="button"
        variant="outline"
        class="size-9 shrink-0 p-0 pointer-coarse:size-[44px]"
        :aria-label="name"
        aria-haspopup="dialog"
        :aria-expanded="open"
        :title="src ? 'Change icon' : 'Choose an icon'"
        data-testid="icon-picker"
      >
        <Icon v-if="src" :name="src" class="size-5" aria-hidden="true" />
        <Icon v-else name="lucide:plus" class="size-4 opacity-50" aria-hidden="true" />
      </AppButton>
    </PopoverTrigger>
    <!-- z-80: page settings open it inside a sheet, which sits at 70 -->
    <AppPopoverContent align="start" class="z-80 flex max-h-[min(26rem,var(--reka-popover-content-available-height))] w-80 flex-col p-3" :aria-label="label">
      <LandingBuilderIconPickerPanel :model-value="model" :text="text" @pick="pick" />
    </AppPopoverContent>
  </Popover>
  <AppBottomSheet v-if="isCompact" v-model:open="open" title="Choose an icon" :confirm-discard="false" :recede="false" close-button>
    <LandingBuilderIconPickerPanel :model-value="model" :text="text" @pick="pick" />
  </AppBottomSheet>
</template>
