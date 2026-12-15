<script setup lang="ts">
/**
 * Autopay on the payments page (docs/spec-payments-owner.md §4.3). Off: one
 * button. On: how, what, the limit, the next and the last payment, Change and
 * Turn Off. Turning off is one tap with a 6 s Undo: the request is sent when
 * the toast ends, or when the page is left (D-9).
 */
import { toast } from "vue-sonner";
import { lastWords, limitWords, nextWords, SCOPE_WORDS, type AutopayView } from "#core/shared/billing/autopay-view";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string | null }>();
const emit = defineEmits<{ changed: [] }>();

const changed = useState<number>("autopay-changed", () => 0);
const view = ref<AutopayView | null>(null);
const sheetOpen = ref(false);
/** Turned off here, the request not yet sent. */
const off = ref(false);
let pending: { orgId: string; timer: ReturnType<typeof setTimeout> } | null = null;

async function load() {
  if (!props.orgId) return;
  const orgId = props.orgId;
  const res = await $fetch<AutopayView>("/api/org/money/autopay", { query: { orgId } }).catch(() => null);
  if (orgId === props.orgId) view.value = res;
}

async function send() {
  if (!pending) return;
  const { orgId, timer } = pending;
  clearTimeout(timer);
  pending = null;
  try {
    // keepalive: still sent when the tab is closed within the six seconds.
    await $fetch("/api/org/money/autopay", { method: "DELETE", query: { orgId }, keepalive: true });
  } catch (err: any) {
    toast.error(failureReason(err, "Autopay is still on. Try turning it off again."));
  }
  await load();
  off.value = false;
  emit("changed");
}

function undo() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending = null;
  off.value = false;
}

function turnOff() {
  if (!props.orgId || pending) return;
  off.value = true;
  pending = { orgId: props.orgId, timer: setTimeout(send, 6000) };
  toast("Autopay is off", { action: { label: "Undo", onClick: undo }, duration: 6000 });
}

const on = computed(() => view.value?.on === true && !off.value);
const shown = computed(() => !!view.value && (view.value.on || view.value.eligible));
const today = () => new Date().toLocaleDateString("en-CA");
const last = computed(() => (view.value ? lastWords(view.value, today()) : null));

function onSaved() {
  emit("changed");
}

watch(() => props.orgId, () => {
  void send();
  view.value = null;
  void load();
});
watch(changed, () => void load());
onMounted(() => {
  void load();
  window.addEventListener("pagehide", send);
});
onBeforeUnmount(() => {
  window.removeEventListener("pagehide", send);
  void send();
});

// The page's ⋯ "Autopay" (spec §2.3): brought into view, its first control focused.
const root = ref<HTMLElement | null>(null);
function reveal() {
  const el = root.value;
  if (!el) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  el.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true });
}

defineExpose({ open: () => (sheetOpen.value = true), reload: load, reveal, shown });
</script>

<template>
  <section v-if="shown && view" ref="root" class="scroll-mt-24 space-y-3" data-testid="autopay-card">
    <h2 class="type-section">Autopay</h2>

    <template v-if="!on">
      <div class="ios-card space-y-3 p-4" data-testid="autopay-off">
        <div>
          <p class="type-card">{{ off ? "Autopay is off" : "Off" }}</p>
          <p class="type-meta">Pay your dues on their due date without thinking about it.</p>
        </div>
        <AppButton v-if="!off" type="button" variant="outline" class="h-11 w-full sm:w-auto" data-testid="autopay-set-up" @click="sheetOpen = true">Set Up Autopay</AppButton>
      </div>
    </template>

    <template v-else>
      <AppGroupedList as="dl" data-testid="autopay-on">
        <AppGroupedField label="Pays with" :value="view.method?.label" />
        <AppGroupedField label="Pays" :value="SCOPE_WORDS[view.scope ?? 'dues']" />
        <AppGroupedField label="Monthly limit" :value="limitWords(view)" />
        <AppGroupedField label="Next payment" :value="nextWords(view)" data-testid="autopay-next" />
        <AppGroupedField v-if="last" label="Last payment" :value="last" data-testid="autopay-last" />
      </AppGroupedList>
      <AppGroupedList>
        <AppGroupedRow button title="Change" data-testid="autopay-change" @click="sheetOpen = true" />
        <!-- allow-raw-button: a whole destructive row -->
        <button type="button" class="ios-press flex min-h-11 w-full items-center px-4 py-3 text-left text-destructive" data-testid="autopay-turn-off" @click="turnOff">
          Turn Off Autopay
        </button>
      </AppGroupedList>
    </template>

    <PaymentAutopaySheet :open="sheetOpen" :org-id="orgId" @close="sheetOpen = false" @saved="onSaved" />
  </section>
</template>
