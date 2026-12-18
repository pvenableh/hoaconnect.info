<script setup lang="ts">
// The live WYSIWYG preview. An iframe to the admin-only /{slug}/admin/site-preview
// route renders the REAL public landing (PublicLanding.vue) from the in-progress
// draft, pushed over postMessage — so theming (which is global on <html>) stays
// isolated from the admin chrome, and the hero's min-h-screen gets a real
// viewport. A classic/modern theme toggle and desktop/mobile width toggle drive
// the frame; the wide "desktop" frame is scaled to fit the pane.
//
// Another host (the page editor) renders its own preview in the default slot
// (given the chosen `device`) instead of the landing iframe, and adds controls
// in the `toolbar` slot; Reload then emits `reload` for it to refetch.
const props = defineProps<{
  slug: string;
  draft?: Record<string, any>;
  /** Which theme the preview forces (classic | modern | luxury). */
  theme?: string;
  /** Light or dark, from the org's landing config. */
  mode?: string;
  /** The site palette (core/shared/landing/palettes.ts): "default" or a swatch id. */
  palette?: string;
  /** The section being edited, by its id on the page: the preview goes to it. */
  focus?: string | null;
}>();

const emit = defineEmits<{
  (e: "reload"): void;
  /** A section clicked in the preview, by its id on the page ("top" for the hero). */
  (e: "pick", id: string): void;
}>();
const slots = useSlots();
const own = computed(() => !!slots.default);

const device = ref<"desktop" | "mobile">("desktop");
const LOGICAL: Record<string, number> = { desktop: 1280, mobile: 390 };

const iframe = ref<HTMLIFrameElement | null>(null);
const pane = ref<HTMLElement | null>(null);
const { width: paneW, height: paneH } = useElementSize(pane);
const ready = ref(false);

const logicalWidth = computed(() => LOGICAL[device.value]!);
const scale = computed(() => (paneW.value ? Math.min(1, paneW.value / logicalWidth.value) : 1));
const frameHeight = computed(() => (scale.value ? paneH.value / scale.value : paneH.value));

// A host's own preview is laid out at the same logical width and scaled to fit,
// as the iframe is; the outer box takes the scaled height so the pane scrolls.
const ownPane = ref<HTMLElement | null>(null);
const ownInner = ref<HTMLElement | null>(null);
const { width: ownPaneW } = useElementSize(ownPane);
const { height: ownInnerH } = useElementSize(ownInner);
const ownScale = computed(() => (ownPaneW.value ? Math.min(1, ownPaneW.value / logicalWidth.value) : 1));

// The forced theme AND mode ride in the URL — changing either reloads the frame
// deterministically. The draft still streams over postMessage (see post()); this
// just guarantees the theme always applies.
const src = computed(
  () =>
    `/${props.slug}/admin/site-preview?theme=${props.theme || "classic"}` +
    `&mode=${props.mode || "light"}&palette=${props.palette || "default"}`
);

function post() {
  if (own.value) return;
  const win = iframe.value?.contentWindow;
  if (!win) return;
  // A plain copy: the draft's nested blocks are reactive proxies, which
  // postMessage can't clone (DataCloneError, and the preview never updates).
  const payload = JSON.parse(JSON.stringify({ ...props.draft, theme: props.theme, mode: props.mode, focus: props.focus ?? null }));
  win.postMessage({ type: "landing-preview", payload }, window.location.origin);
}

function onMessage(e: MessageEvent) {
  if (e.origin !== window.location.origin) return;
  if (e.data?.type === "landing-preview-ready") {
    ready.value = true;
    post();
  }
  if (e.data?.type === "landing-preview-pick" && e.source === iframe.value?.contentWindow) emit("pick", String(e.data.id));
}

// Push on every draft / theme / device change. Debounced with setTimeout (NOT
// requestAnimationFrame, which browsers throttle while the tab/pane is hidden —
// that would silently freeze the theme toggle). No `ready` gate: a post before
// the iframe is listening is simply lost, and the ready handshake + @load
// fallback cover the initial state, so user-driven toggles always land.
let postTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => [props.draft, props.theme, props.focus, device.value],
  () => {
    if (postTimer) return;
    postTimer = setTimeout(() => {
      postTimer = null;
      post();
    }, 30);
  },
  { deep: true }
);

// Fallback for a missed ready handshake: once the iframe document loads, give
// its app a tick to mount its message listener, then push the current draft.
function onIframeLoad() {
  setTimeout(post, 150);
}

onMounted(() => window.addEventListener("message", onMessage));
onBeforeUnmount(() => {
  window.removeEventListener("message", onMessage);
  if (postTimer) clearTimeout(postTimer);
});

function reload() {
  if (own.value) {
    emit("reload");
    return;
  }
  ready.value = false;
  if (iframe.value) iframe.value.src = src.value;
}
</script>

<template>
  <div class="rounded-xl border t-border overflow-hidden flex flex-col h-full">
    <!-- Toolbar -->
    <div class="flex items-center justify-between gap-2 px-3 py-2 border-b t-border t-bg-subtle/50">
      <span class="text-xs font-medium t-text-secondary flex items-center gap-1.5">
        <Icon name="lucide:eye" class="w-3.5 h-3.5" /> Live preview
      </span>
      <div class="flex items-center gap-2">
        <slot name="toolbar" />
        <div class="inline-flex rounded-full border t-border p-0.5">
          <button
            v-for="d in (['desktop', 'mobile'] as const)"
            :key="d"
            type="button"
            class="inline-flex items-center justify-center h-7 w-8 rounded-full transition-colors"
            :class="device === d ? 'bg-primary text-primary-foreground' : 't-text-muted hover:t-text'"
            :title="d === 'desktop' ? 'Desktop' : 'Mobile'"
            @click="device = d"
          >
            <Icon :name="d === 'desktop' ? 'lucide:monitor' : 'lucide:smartphone'" class="w-4 h-4" />
          </button>
        </div>
        <button type="button" class="p-1.5 rounded-md hover:t-bg-subtle t-text-muted" title="Reload preview" @click="reload">
          <Icon name="lucide:rotate-cw" class="w-4 h-4" />
        </button>
      </div>
    </div>

    <!-- Frame pane -->
    <div v-if="own" ref="ownPane" class="relative flex-1 t-bg-subtle/30 overflow-y-auto overflow-x-hidden" style="min-height: 60vh">
      <div :style="{ height: ownInnerH * ownScale + 'px' }">
        <div
          ref="ownInner"
          class="t-bg origin-top-left"
          :style="{ width: logicalWidth + 'px', transform: `scale(${ownScale})` }"
        >
          <slot :device="device" />
        </div>
      </div>
    </div>
    <div v-else ref="pane" class="relative flex-1 t-bg-subtle/30 overflow-hidden" style="min-height: 60vh">
      <div
        v-if="!ready"
        class="absolute inset-0 flex items-center justify-center t-text-muted pointer-events-none z-10"
      >
        <Icon name="lucide:loader-circle" class="w-6 h-6 animate-spin" />
      </div>
      <iframe
        ref="iframe"
        :src="src"
        title="Public site preview"
        class="border-0 bg-white origin-top-left"
        @load="onIframeLoad"
        :style="{
          width: logicalWidth + 'px',
          height: frameHeight + 'px',
          transform: `scale(${scale})`,
        }"
      />
    </div>
  </div>
</template>
