<!--
  GuidePanel — "How This Works" for one screen (docs/spec-guides.md §3.1): the
  guides for this person and this community's setup. Draws nothing without any.
-->
<script setup lang="ts">
import { createReusableTemplate } from "@vueuse/core";
import { Sheet, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { fillGuide, guidesFor, lawFoot } from "#core/shared/guides/select";
import { SCREEN_NAMES } from "#core/shared/guides/index";
import type { GuideScreen } from "#core/shared/guides/types";

const props = defineProps<{ screen: GuideScreen; /** No button here: a menu opens it (`show`). */ menu?: boolean }>();
const emit = defineEmits<{ closed: [] }>();

const { contextFor, load, off, showAgain, orgId } = useGuides();
const { buildOrgPath } = useOrgNavigation();
const { isCompact } = useWidthClass();

onMounted(() => void load());
watch(orgId, () => void load());

const guides = computed(() => {
  const ctx = contextFor(props.screen);
  return ctx ? guidesFor(ctx).map((g) => fillGuide(g, ctx)) : [];
});
const title = computed(() => `How ${SCREEN_NAMES[props.screen]} works`);

const open = ref(false);
const openId = ref<string | null>(null);
const trigger = ref<{ $el?: HTMLElement } | null>(null);

function show() {
  openId.value = guides.value.length === 1 ? guides.value[0]!.id : null;
  open.value = true;
}
watch(open, (now) => {
  if (!now) nextTick(() => (props.menu ? emit("closed") : trigger.value?.$el?.focus?.()));
});
defineExpose({ show, available: computed(() => guides.value.length > 0) });
function go(path: string) {
  open.value = false;
  navigateTo(buildOrgPath(path));
}
const toggle = (id: string) => {
  openId.value = openId.value === id ? null : id;
};
const hasDismissed = computed(() => !!off.value?.length);

const [DefineBody, ReuseBody] = createReusableTemplate();
</script>

<template>
  <template v-if="guides.length">
    <AppButton
      v-if="!menu"
      ref="trigger"
      variant="ghost"
      :size="isCompact ? 'icon' : 'sm'"
      :aria-label="isCompact ? 'How This Works' : undefined"
      aria-haspopup="dialog"
      :data-header-more="isCompact ? '' : undefined"
      data-testid="guide-trigger"
      @click="show"
    >
      <Icon name="lucide:circle-help" class="size-4" />
      <template v-if="!isCompact">How This Works</template>
    </AppButton>

    <DefineBody>
      <ul class="flex flex-col gap-2">
        <li v-for="guide in guides" :key="guide.id" class="guide-card">
          <h3>
            <button type="button" class="guide-card__head" :aria-expanded="openId === guide.id" @click="toggle(guide.id)">
              <span class="min-w-0 flex-1">
                <span class="type-body block font-medium">{{ guide.title }}</span>
                <span class="type-meta block">{{ guide.summary }}</span>
              </span>
              <Icon :name="openId === guide.id ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="size-4 shrink-0" />
            </button>
          </h3>
          <div v-if="openId === guide.id" class="px-3 pb-3">
            <ol class="type-body flex list-decimal flex-col gap-2 pl-5">
              <li v-for="step in guide.steps" :key="step.text">
                {{ step.text }}
                <div v-if="step.link">
                  <AppButton variant="outline" size="sm" class="mt-1" @click="go(step.link.path)">{{ step.link.label }}</AppButton>
                </div>
              </li>
            </ol>
            <p v-if="guide.law" class="type-meta mt-3">{{ lawFoot(guide) }}</p>
          </div>
        </li>
      </ul>
      <div v-if="hasDismissed" class="guide-tips">
        <p class="type-meta">Tips you've turned off</p>
        <AppButton variant="ghost" size="sm" data-testid="guide-show-tips" @click="showAgain">Show Tips Again</AppButton>
      </div>
    </DefineBody>

    <AppBottomSheet v-if="isCompact" v-model:open="open" :title="title" :confirm-discard="false" close-button>
      <ReuseBody />
    </AppBottomSheet>
    <Sheet v-else v-model:open="open">
      <AppSheetContent class="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader class="p-0">
          <SheetTitle>{{ title }}</SheetTitle>
        </SheetHeader>
        <div class="mt-4">
          <ReuseBody />
        </div>
      </AppSheetContent>
    </Sheet>
  </template>
</template>

<style scoped>
.guide-card {
  border: 1px solid color-mix(in srgb, var(--theme-text-primary) 14%, transparent);
  border-radius: 16px;
}
.guide-card__head {
  display: flex;
  width: 100%;
  min-height: 44px;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem;
  text-align: left;
}
.guide-tips {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-top: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid color-mix(in srgb, var(--theme-text-primary) 14%, transparent);
}
</style>
