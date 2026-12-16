<script setup lang="ts">
// The section palette: a dialog of drawn kinds of section, then the ones that
// show what the community already keeps (About, Amenities, Board…). A section
// that can only be there once says so. Emits the new block id so the page can expand + scroll to it.
//
// Another host (the page editor) passes its own `adder` (how a block is added),
// its own `builtins` list, the dialog's copy, and more groups in the `extra`
// slot ({ add } adds through the host and closes the dialog). Without them the
// palette is the landing's, from the builder context.
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useOptionalLandingBuilderContext,
  type PaletteAdder,
  type PaletteBuiltin,
} from "#core/app/composables/useLandingBuilder";
import type { LandingBlockType } from "#core/shared/utils/landing";
import { SECTION_KINDS } from "#core/shared/landing/sketches";
import { CONTENT_KINDS, type ContentKind } from "#core/shared/landing/section-kinds";

const props = defineProps<{
  adder?: PaletteAdder;
  builtins?: PaletteBuiltin[];
  title?: string;
  description?: string;
  builtinsLabel?: string;
  /** Where the new section goes; the end when omitted. */
  at?: number;
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ (e: "added", id: string): void }>();

const ctx = useOptionalLandingBuilderContext();
const builder = computed<PaletteAdder>(() => {
  if (props.adder) return props.adder;
  if (!ctx) throw new Error("LandingBuilderPalette needs an adder outside the landing builder");
  return ctx.builder;
});

// The landing's own sections that are a kind like any other…
const LANDING_KINDS: Record<string, LandingBlockType> = { listings: "listings", questions: "faq", closing: "contact" };
const kinds = computed(() => (props.builtins ? CONTENT_KINDS : SECTION_KINDS));
// …and the rest, which show what the community already keeps elsewhere.
const LANDING_BUILTINS: PaletteBuiltin[] = [
  { type: "about", label: "About", icon: "lucide:text", desc: "A short description of your community" },
  { type: "amenities", label: "Amenities", icon: "lucide:sparkles", desc: "Highlights shown in a grid" },
  { type: "location", label: "Map and area", icon: "lucide:map-pin", desc: "Map, walk and bike scores, nearby places" },
  { type: "gallery", label: "Gallery", icon: "lucide:images", desc: "Photos from your library, edge to edge" },
  { type: "board", label: "Board", icon: "lucide:users", desc: "Your board of directors" },
];
const BUILTINS = computed<PaletteBuiltin[]>(() => props.builtins ?? LANDING_BUILTINS);

const taken = (kind: string) => !!LANDING_KINDS[kind] && builder.value.has(LANDING_KINDS[kind]);
function addKind(kind: string) {
  const builtin = LANDING_KINDS[kind];
  emit("added", builtin ? builder.value.addBuiltinBlock(builtin, props.at) : builder.value.addKind(kind as ContentKind, props.at));
  open.value = false;
}
function addBuiltin(type: string) {
  if (builder.value.has(type)) return;
  emit("added", builder.value.addBuiltinBlock(type, props.at));
  open.value = false;
}
/** For the `extra` slot: add through the host's own function, then close. */
function addExtra(make: () => string) {
  emit("added", make());
  open.value = false;
}
</script>

<template>
  <Dialog v-model:open="open">
    <AppDialogContent class="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{{ title ?? "Add a section" }}</DialogTitle>
        <DialogDescription>
          {{ description ?? "Pick what you want to say. The layout is done for you, and you can change it later." }}
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-5">
        <LandingBuilderKindGrid :kinds="kinds" :taken="taken" @pick="addKind" />

        <div v-if="BUILTINS.length">
          <p class="text-[11px] uppercase tracking-wide font-semibold t-text-muted mb-2">{{ builtinsLabel ?? "From your community" }}</p>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              v-for="b in BUILTINS"
              :key="b.type"
              type="button"
              :disabled="builder.has(b.type)"
              class="text-left rounded-lg border t-border p-3 transition-colors flex items-start gap-3"
              :class="builder.has(b.type) ? 'opacity-60 cursor-default' : 'hover:border-primary/50 hover:t-bg-subtle'"
              @click="addBuiltin(b.type)"
            >
              <Icon :name="b.icon" class="w-5 h-5 t-text-accent shrink-0 mt-0.5" />
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-medium t-text">{{ b.label }}</span>
                <span class="block text-xs t-text-muted">{{ b.desc }}</span>
              </span>
              <span
                v-if="builder.has(b.type)"
                class="text-[10px] uppercase tracking-wide font-semibold t-text-muted shrink-0 inline-flex items-center gap-1"
              >
                <Icon name="lucide:check" class="w-3.5 h-3.5" /> Added
              </span>
            </button>
          </div>
        </div>

        <slot name="extra" :add="addExtra" />
      </div>
    </AppDialogContent>
  </Dialog>
</template>
