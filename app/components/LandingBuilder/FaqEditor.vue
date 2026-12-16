<script setup lang="ts">
// Inline editor for a Questions section. The landing's questions live on
// landing.faq (from the builder context) and its `block` holds the label and
// title; a page's FAQ block passes its own `items`, edited in place.
import { useOptionalLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import type { LandingBlock, LandingFaqItem } from "#core/shared/utils/landing";

const props = defineProps<{ items?: LandingFaqItem[]; block?: LandingBlock }>();
const ctx = useOptionalLandingBuilderContext();

const list = computed<LandingFaqItem[]>({
  get: () => props.items ?? ctx?.landing.value.faq ?? [],
  set: (next) => {
    // A page's array belongs to its block, so it is refilled rather than replaced.
    if (props.items) list.value.splice(0, list.value.length, ...next);
    else if (ctx) ctx.landing.value.faq = next;
  },
});
const add = () => (list.value = [...list.value, { question: "", answer: "" }]);
</script>

<template>
  <div class="space-y-4">
    <LandingBuilderHeadFields v-if="block" :block="block" title label-placeholder="Questions" title-placeholder="Frequently Asked" />
    <LandingBuilderRows v-model="list" noun="question" :name-of="(f: LandingFaqItem) => f.question">
      <template #default="{ item, index }">
        <div class="min-w-0 flex-1 space-y-1">
          <AppInput v-model="item.question" placeholder="How do I reserve the rooftop?" :aria-label="`Question ${index + 1}`" />
          <AppTextarea v-model="item.answer" rows="2" placeholder="Answer" :aria-label="`Answer ${index + 1}`" />
        </div>
      </template>
      <template #footer>
        <AppButton type="button" variant="outline" size="sm" data-add-row @click="add"><Icon name="lucide:plus" class="mr-1.5 size-4" /> Add question</AppButton>
      </template>
    </LandingBuilderRows>
  </div>
</template>
