<script setup lang="ts">
// Inline editor for the For sale section (listings live on landing.listings).
// Paste a link and a known site fills in its name, line and icon. A photo or a
// price turns the cards into unit cards, so those fields wait behind a button.
import { useLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import { linesToItems, listingFromUrl } from "#core/shared/landing/paste";
import type { LandingBlock, LandingListing, ListingType } from "#core/shared/utils/landing";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

defineProps<{ block: LandingBlock }>();
const { landing } = useLandingBuilderContext();
const id = useId();

const link = ref("");
const problem = ref("");
/** Add every address in `text`; false when one isn't an address. */
function addLinks(text: string): boolean {
  const found = linesToItems(text).map(listingFromUrl);
  if (!found.length || found.some((f) => !f)) {
    problem.value = "That isn't a web address. Copy it from your browser's address bar.";
    return false;
  }
  problem.value = "";
  landing.value.listings = [
    ...landing.value.listings,
    ...found.map((f) => ({ type: f!.type, title: f!.title, url: f!.url, description: f!.description, icon: f!.icon, price: "", image: null })),
  ];
  link.value = "";
  return true;
}
function onPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData("text/plain") ?? "";
  if (link.value || !linesToItems(text).every(listingFromUrl)) return; // not an address: let it land in the box
  if (addLinks(text)) e.preventDefault();
}

const opened = ref(new Set<LandingListing>());
const isUnit = (l: LandingListing) => !!l.image || !!l.price?.trim() || opened.value.has(l);
const TYPES: [ListingType, string][] = [
  ["sale", "For sale"],
  ["rental", "For rent"],
];
</script>

<template>
  <div class="space-y-4">
    <LandingBuilderHeadFields :block="block" title words title-placeholder="Available Units" />

    <div class="space-y-1.5">
      <Label :for="`${id}-link`">Add a listing</Label>
      <div class="flex items-center gap-2">
        <AppInput
          :id="`${id}-link`"
          v-model="link"
          class="flex-1"
          inputmode="url"
          autocomplete="off"
          placeholder="Paste a link from Zillow, Redfin, Trulia…"
          :aria-invalid="!!problem"
          :aria-describedby="problem ? `${id}-problem` : undefined"
          @paste="onPaste"
          @keydown.enter.prevent="addLinks(link)"
          @update:model-value="problem = ''"
        />
        <AppButton type="button" variant="outline" size="sm" :disabled="!link.trim()" @click="addLinks(link)">Add</AppButton>
      </div>
      <p v-if="problem" :id="`${id}-problem`" class="text-sm text-destructive" role="alert">{{ problem }}</p>
    </div>

    <LandingBuilderRows v-if="landing.listings.length" v-model="landing.listings" noun="listing" :name-of="(l: LandingListing) => l.title">
      <template #default="{ item, index }">
        <LandingBuilderIconPicker v-model="item.icon" :text="`${item.title} ${item.description ?? ''}`" :label="`Icon for ${item.title || 'this listing'}`" />
        <div class="min-w-0 flex-1 space-y-1">
          <AppInput v-model="item.title" placeholder="Name" :aria-label="`Name of listing ${index + 1}`" />
          <AppInput v-model="item.description" placeholder="One line about it (optional)" :aria-label="`Line under listing ${index + 1}`" />
          <AppInput v-model="item.url" placeholder="Link" inputmode="url" :aria-label="`Link of listing ${index + 1}`" />
          <div v-if="isUnit(item)" class="space-y-2 pt-1">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <AppInput v-model="item.price" class="min-w-32 flex-1" placeholder="$650,000 or $3,200 a month" :aria-label="`Price of listing ${index + 1}`" />
              <label v-for="[value, text] in TYPES" :key="value" class="flex cursor-pointer items-center gap-1.5 text-sm t-text-secondary">
                <input v-model="item.type" type="radio" :name="`${id}-type-${index}`" :value="value" /> {{ text }}
              </label>
            </div>
            <LandingBuilderImageField v-model="item.image" thumb-class="h-14 w-20" title="Listing image" />
          </div>
        </div>
      </template>
      <template #menu="{ item }">
        <DropdownMenuItem v-if="!isUnit(item)" @select="opened.add(item)">Add a photo or price</DropdownMenuItem>
      </template>
    </LandingBuilderRows>
  </div>
</template>
