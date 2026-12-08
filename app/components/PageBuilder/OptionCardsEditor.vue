<!-- Option cards and their optional email vote (docs/spec-page-themes.md §2.5). Edits the block in place. -->
<script setup lang="ts">
import { MAX_OPTIONS, type PageOption, type PageOptionCardsBlock } from "#core/shared/pages/blocks";
import { deadlineFromInput, deadlineToInput, moveItem, newOption, newVote, voteEmailProblem } from "#core/shared/pages/editor";
import { VOTE_NOT_COUNTED_TEXT } from "#core/shared/pages/labels";

const props = defineProps<{ block: PageOptionCardsBlock }>();
// Edited in place, through a local handle (as LandingBuilderContentEditor does).
const b = computed(() => props.block);

const hasVote = computed({
  get: () => !!b.value.vote,
  set: (on: boolean) => {
    if (on) b.value.vote = newVote();
    else delete b.value.vote;
  },
});

const addImage = (o: PageOption, file: string | null) => {
  if (file) o.images.push({ file, alt: "", fit: "cover" });
};
function setImage(o: PageOption, i: number, file: string | null) {
  if (file) o.images[i]!.file = file;
  else o.images.splice(i, 1);
}
const setChips = (o: PageOption, value: string | number) => (o.chips = String(value) ? String(value).split("\n") : []);
</script>

<template>
  <div class="grid gap-4">
    <PageBuilderSectionHeadFields :block="block" />
    <div class="grid gap-1.5">
      <Label :for="`options-columns-${b.id}`">Columns</Label>
      <select :id="`options-columns-${b.id}`" v-model.number="b.columns" class="h-9 w-24 rounded-md border border-input bg-background px-3 text-sm">
        <option v-for="n in 3" :key="n" :value="n">{{ n }}</option>
      </select>
    </div>

    <div v-for="(o, i) in b.options" :key="i" class="grid gap-2 border-t t-border pt-3" :data-option="i">
      <div class="flex items-center justify-between gap-2">
        <p class="type-micro t-text-muted">Option {{ i + 1 }}</p>
        <PageBuilderItemControls :index="i" :count="b.options.length" what="option" @move="moveItem(b.options, i, $event)" @remove="b.options.splice(i, 1)" />
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <AppInput v-model="o.eyebrow" maxlength="30" placeholder="Small label (Option 1)" :aria-label="`Option ${i + 1} label`" />
        <AppInput v-model="o.title" maxlength="80" placeholder="Title (needed)" :aria-label="`Option ${i + 1} title`" />
      </div>
      <AppTextarea v-model="o.text" rows="3" maxlength="600" placeholder="Text" :aria-label="`Option ${i + 1} text`" />
      <AppTextarea
        :model-value="o.chips.join('\n')"
        rows="2"
        placeholder="Tags, one per line (up to 8)"
        :aria-label="`Option ${i + 1} tags`"
        @update:model-value="setChips(o, $event)"
      />
      <div v-for="(img, n) in o.images" :key="n" class="grid gap-2">
        <LandingBuilderImageField :model-value="img.file" title="Option image" @update:model-value="setImage(o, n, $event)" />
        <AppInput v-model="img.alt" maxlength="120" placeholder="Describe the image" :aria-label="`Option ${i + 1} image ${n + 1} description`" />
        <label class="text-xs t-text-muted inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" :checked="img.fit === 'contain'" @change="img.fit = ($event.target as HTMLInputElement).checked ? 'contain' : 'cover'" />
          Fit whole image (contain) instead of fill
        </label>
      </div>
      <LandingBuilderImageField v-if="o.images.length < 2" :model-value="null" title="Option image" @update:model-value="addImage(o, $event)" />
      <PageBuilderLinksField v-model="o.links" :max="3" />
      <label class="flex items-center gap-2 text-sm t-text-secondary cursor-pointer">
        <input v-model="o.selected" type="checkbox" />
        Mark as chosen
      </label>
    </div>

    <AppButton type="button" variant="outline" size="sm" class="justify-self-start" :disabled="b.options.length >= MAX_OPTIONS" @click="b.options.push(newOption())">
      <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add option
    </AppButton>

    <div class="grid gap-3 border-t t-border pt-3">
      <div class="flex items-center justify-between gap-3">
        <div>
          <Label class="b">Vote by email</Label>
          <p class="text-xs t-text-muted">{{ VOTE_NOT_COUNTED_TEXT }}</p>
        </div>
        <AppSwitch v-model="hasVote" aria-label="Vote by email" />
      </div>
      <template v-if="b.vote">
        <div class="grid gap-1.5">
          <Label :for="`vote-email-${b.id}`">Send votes to</Label>
          <AppInput :id="`vote-email-${b.id}`" v-model="b.vote.email" type="email" placeholder="board@example.com" />
          <p v-if="b.vote.email && voteEmailProblem(b.vote.email)" class="text-xs text-destructive">{{ voteEmailProblem(b.vote.email) }}</p>
        </div>
        <div class="grid gap-1.5">
          <Label :for="`vote-subject-${b.id}`">Email subject</Label>
          <AppInput :id="`vote-subject-${b.id}`" v-model="b.vote.subject" maxlength="120" placeholder="Paint colour vote" />
        </div>
        <div class="grid gap-1.5">
          <Label :for="`vote-deadline-${b.id}`">Voting closes (optional)</Label>
          <DateTimeInput
            :id="`vote-deadline-${b.id}`"
            :model-value="deadlineToInput(b.vote.deadline)"
            @update:model-value="b.vote!.deadline = deadlineFromInput($event)"
          />
        </div>
        <div class="grid gap-1.5">
          <Label :for="`vote-note-${b.id}`">Note above the options</Label>
          <AppTextarea :id="`vote-note-${b.id}`" v-model="b.vote.note" rows="2" maxlength="300" />
        </div>
        <label class="flex items-center gap-2 text-sm t-text-secondary cursor-pointer">
          <input v-model="b.vote.closed" type="checkbox" />
          Voting is closed
        </label>
      </template>
    </div>
  </div>
</template>
