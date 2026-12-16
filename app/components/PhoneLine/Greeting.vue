<!--
  PhoneLineGreeting — "Greeting and hours" (docs/spec-phone-line.md §14.6): the
  greeting, quiet hours (a switch, From and To) and the after-hours message.
  Empty text goes back to the default, shown as the placeholder.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { zoneWords } from "#core/app/composables/usePhoneLine";
import { failureReason } from "#core/shared/failure-reason";
import { TEXT_MAX } from "#core/shared/phone/limits";
import type { PhoneState } from "#core/shared/phone/types";

type Line = NonNullable<PhoneState["line"]>;
const props = defineProps<{ line: Line }>();
const emit = defineEmits<{ saved: [state: PhoneState] }>();

const api = usePhoneLine();
const saving = useSaving();

const greeting = ref("");
const afterHours = ref("");
const quietOn = ref(false);
const start = ref("");
const end = ref("");
const errorText = ref<string | null>(null);

function fill(l: Line) {
  greeting.value = l.greeting ?? "";
  afterHours.value = l.afterHours ?? "";
  quietOn.value = l.quiet.enabled;
  start.value = l.quiet.start ?? "";
  end.value = l.quiet.end ?? "";
}
fill(props.line);
// A reread after another section's save (voice, choices) must not eat what is half typed here.
watch(
  // One source each: a single getter that builds an array would fire on every reread.
  [() => props.line.greeting, () => props.line.afterHours, () => props.line.quiet.enabled, () => props.line.quiet.start, () => props.line.quiet.end],
  () => {
    if (!saving.active.value) fill(props.line);
  },
);

const overnight = computed(() => quietOn.value && !!start.value && !!end.value && start.value > end.value);
const counter = (s: string) => (s.length >= 250 ? `${s.length}/${TEXT_MAX}` : "");

async function save() {
  await saving.run(async () => {
    errorText.value = null;
    try {
      const state = await api.patchLine({
        greeting: greeting.value.trim() || null,
        afterHours: afterHours.value.trim() || null,
        quiet: { enabled: quietOn.value, start: start.value || null, end: end.value || null },
      });
      toast.success("Saved");
      emit("saved", state);
    } catch (e) {
      errorText.value = failureReason(e, "We couldn't save that. Try again.");
    }
  });
}
</script>

<template>
  <section aria-labelledby="phone-greeting-title" data-testid="phone-greeting">
    <form :ref="saving.root" class="space-y-4" @submit.prevent="save">
      <h2 id="phone-greeting-title" class="type-section t-text">Greeting and hours</h2>

      <div class="grid gap-1.5">
        <Label for="phone-greeting">Greeting</Label>
        <AppTextarea id="phone-greeting" v-model="greeting" :maxlength="TEXT_MAX" rows="3" :placeholder="line.defaults.greeting" />
        <div class="flex justify-between gap-3">
          <p class="type-meta t-text-muted">The menu is read right after this.</p>
          <p v-if="counter(greeting)" class="type-meta t-text-muted tabular-nums" data-testid="phone-greeting-count">{{ counter(greeting) }}</p>
        </div>
      </div>

      <div class="flex items-center justify-between gap-3">
        <Label for="phone-quiet">Send calls to voicemail at set hours</Label>
        <AppSwitch id="phone-quiet" v-model="quietOn" />
      </div>

      <div v-if="quietOn" class="space-y-4" data-testid="phone-quiet-fields">
        <div class="grid grid-cols-2 gap-3">
          <div class="grid gap-1.5">
            <Label for="phone-quiet-start">From</Label>
            <AppInput id="phone-quiet-start" v-model="start" type="time" />
          </div>
          <div class="grid gap-1.5">
            <Label for="phone-quiet-end">To</Label>
            <AppInput id="phone-quiet-end" v-model="end" type="time" />
          </div>
        </div>
        <p class="type-meta t-text-muted">
          Every day, in your community's time ({{ zoneWords(line.quiet.timeZone) }})<template v-if="overnight">. Ends the next morning</template>
        </p>
        <div class="grid gap-1.5">
          <Label for="phone-after-hours">After-hours message</Label>
          <AppTextarea id="phone-after-hours" v-model="afterHours" :maxlength="TEXT_MAX" rows="3" :placeholder="line.defaults.afterHours" />
          <p v-if="counter(afterHours)" class="type-meta t-text-muted tabular-nums text-right">{{ counter(afterHours) }}</p>
        </div>
      </div>

      <p v-if="errorText" role="alert" class="type-meta text-destructive" data-testid="phone-greeting-error">{{ errorText }}</p>
      <AppButton type="submit" :saving="saving.is()" data-phone-save-greeting>Save</AppButton>
    </form>
  </section>
</template>
