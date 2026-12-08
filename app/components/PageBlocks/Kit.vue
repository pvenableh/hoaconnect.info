<!--
  The page blocks with sample data, for /ui-kit (docs/spec-page-themes.md §4).
  The theme switch is scoped to this frame: it never changes the app's own.
-->
<script setup lang="ts">
import { normalizePageBlocks, writtenBlocksOnly } from "#core/shared/pages/blocks";

const theme = ref("classic");
const mode = ref("light");
const themes = ["classic", "modern", "luxury"].map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }));
const modes = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }];

const vote = { email: "board@example.com", subject: "Door numbers" };
const options = [
  { eyebrow: "Option 1", title: "Top justified", text: "Numbers sit at the top of the frame.", chips: ["Brass", "No extra cost"], selected: true },
  { eyebrow: "Option 2", title: "Vertically stacked", text: "Numbers read downwards beside the door.", chips: ["Black"], links: [{ label: "See the hardware", url: "https://example.com" }] },
];
const blocks = writtenBlocksOnly(normalizePageBlocks([
  {
    id: "kit_info", type: "info_cards", number_label: "01", category: "Amenities", title: "Laundry room", columns: 2,
    items: [
      { label: "Access", title: "Door code", value: "0000#" },
      { label: "App", title: "Pay by phone", text: "Add value in the laundry app, then scan the machine.", links: [{ label: "Get the app", url: "https://example.com" }] },
    ],
  },
  { id: "kit_open", type: "option_cards", number_label: "02", category: "Vote", title: "An open vote", options, vote: { ...vote, note: "One vote per home." } },
  { id: "kit_closed", type: "option_cards", number_label: "03", category: "Result", title: "A closed vote", options, vote: { ...vote, closed: true } },
  {
    id: "kit_compare", type: "compare", number_label: "04", category: "Costs", title: "Three systems", columns: ["System A", "System B", "System C"],
    rows: [
      { label: "Works offline", cells: [{ text: "Yes", tone: "good" }, { text: "Partly", tone: "warn" }, { text: "No", tone: "bad" }] },
      { label: "Five years", cells: [{ text: "$4,100" }, { text: "$7,900" }, { text: "$6,300" }] },
    ],
    footnote: "Sample figures.",
  },
]));
const noImage = () => "";
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap gap-3">
      <AppSegmentedControl v-model="theme" :items="themes" size="sm" label="Site theme" />
      <AppSegmentedControl v-model="mode" :items="modes" size="sm" label="Mode" />
    </div>
    <div class="t-bg t-text rounded-xl overflow-hidden border t-border" :class="`theme-${theme}-${mode}`" data-testid="kit-page-blocks">
      <PageBlocksBanner title="About the building" eyebrow="Harbour district" tagline="Home on the water" />
      <PageBlocksBody :blocks="blocks" :image-url="noImage" />
    </div>
  </div>
</template>
