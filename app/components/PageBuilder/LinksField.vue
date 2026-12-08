<!-- The links under a section, card or option (docs/spec-page-themes.md §2.2). -->
<script setup lang="ts">
import { linkProblem, moveItem } from "#core/shared/pages/editor";
import { MAX_LINK_LABEL_LENGTH, MAX_LINK_URL_LENGTH, type LandingLink } from "#core/shared/utils/landing";

defineProps<{ max: number }>();
const links = defineModel<LandingLink[]>();
const rows = computed<LandingLink[]>(() => links.value ?? []);

const add = () => (links.value = [...(links.value ?? []), { label: "", url: "" }]);
const remove = (i: number) => (links.value = (links.value ?? []).filter((_, n) => n !== i));
function move(i: number, direction: -1 | 1) {
  const next = [...(links.value ?? [])];
  moveItem(next, i, direction);
  links.value = next;
}
</script>

<template>
  <div class="grid gap-2">
    <div class="flex items-center justify-between gap-2">
      <Label>Links</Label>
      <AppButton type="button" variant="outline" size="sm" :disabled="rows.length >= max" @click="add">
        <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add link
      </AppButton>
    </div>
    <div v-for="(link, index) in rows" :key="index" class="grid gap-1">
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex-1 min-w-32">
          <AppInput v-model="link.label" :maxlength="MAX_LINK_LABEL_LENGTH" placeholder="Label" :aria-label="`Link ${index + 1} label`" />
        </div>
        <div class="flex-[2] min-w-40">
          <AppInput v-model="link.url" :maxlength="MAX_LINK_URL_LENGTH" placeholder="Web, email or page address" :aria-label="`Link ${index + 1} address`" />
        </div>
        <PageBuilderItemControls :index="index" :count="rows.length" what="link" @move="move(index, $event)" @remove="remove(index)" />
      </div>
      <p v-if="linkProblem(link)" class="text-xs text-destructive">{{ linkProblem(link) }}</p>
    </div>
  </div>
</template>
