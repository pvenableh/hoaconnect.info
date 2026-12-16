<!--
  PhoneLineStateCard — every screen of the phone line that is not the full page
  and not loading or failed (docs/spec-phone-line.md §14.2). One screen per
  state, its own words, its one action. `screen` is `phoneScreen(state, false)`.
-->
<script setup lang="ts">
import { ADDONS } from "#core/shared/billing/addons";
import type { PhoneScreen } from "#core/app/composables/usePhoneLine";
import { dayWords } from "#core/app/composables/usePhoneLine";
import type { PhoneState } from "#core/shared/phone/types";

const props = defineProps<{
  screen: PhoneScreen;
  state: PhoneState;
  yearly?: boolean;
  /** The pressed button is saving. */
  saving?: boolean;
  /** The calls list is shown under the held and gone screens by the page. */
}>();
const emit = defineEmits<{ turnOn: []; chooseNumber: [] }>();

const line = computed(() => props.state.line);
const price = computed(() =>
  props.yearly ? `$${ADDONS.phone_line.yearlyPrice} a year` : `$${ADDONS.phone_line.monthlyPrice} a month`,
);
const altPrice = computed(() =>
  props.yearly ? `$${ADDONS.phone_line.monthlyPrice} a month` : `$${ADDONS.phone_line.yearlyPrice} a year`,
);
const heldText = computed(() => {
  const until = dayWords(line.value?.releaseOn);
  return `We're holding ${line.value?.numberLabel ?? "your number"}${until ? ` until ${until}` : ""}. Turn the phone line back on before then to keep it.`;
});

interface Card {
  title: string;
  body: string;
  fine?: string;
  action?: { label: string; event: "turnOn" | "chooseNumber"; savingLabel?: string };
  pending?: boolean;
}
const card = computed<Card>(() => {
  switch (props.screen) {
    case "off_new":
    case "off_demo":
      return {
        title: "Give your community its own phone number",
        body: "Callers hear your greeting and pick who they need. The call goes to that person's phone, and their number is never shown. If nobody answers, the message is written out and sent to them.",
        fine: `${price.value}, or ${altPrice.value}, on your HOA Connect subscription. Calls are included, up to about 600 minutes a month.`,
        action: { label: "Turn on phone line", event: "turnOn" },
      };
    case "off_held":
      return { title: "Your phone line is off", body: heldText.value, action: { label: "Turn back on", event: "turnOn" } };
    case "off_gone":
      return {
        title: "Your phone line is off",
        body: "Your old number has been released. Your greeting and menu are saved for when you choose a new one.",
        action: { label: "Turn on phone line", event: "turnOn" },
      };
    case "not_ready":
      return { title: "Phone service isn't ready yet", body: "We're finishing the set-up on our side. Contact support if this doesn't clear." };
    case "no_number":
      return {
        title: "Choose your number",
        body: "Pick a local number for your community. It stays yours when the board changes.",
        action: { label: "Choose a number", event: "chooseNumber" },
      };
    case "pending":
      return { title: `Setting up ${line.value?.numberLabel ?? "your number"}…`, body: "This usually takes a few seconds.", pending: true };
    case "suspended":
      return { title: "Turning your phone line back on…", body: "This can take up to 15 minutes. Your number is safe.", pending: true };
    case "released":
      return {
        title: "Choose a new number",
        body: "Your greeting and menu are saved.",
        action: { label: "Choose a number", event: "chooseNumber" },
      };
    default:
      return { title: "", body: "" };
  }
});
const demoBlocked = computed(() => props.screen === "off_demo");
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" :data-screen="screen" aria-labelledby="phone-state-title">
    <div class="flex items-start gap-3">
      <span class="size-10 shrink-0 rounded-xl t-bg-subtle flex items-center justify-center" aria-hidden="true">
        <span v-if="card.pending" class="spinner-ios" />
        <Icon v-else name="lucide:phone" class="size-5 t-text-muted" />
      </span>
      <div class="min-w-0 flex-1 space-y-1">
        <h2 id="phone-state-title" class="type-card t-text">{{ card.title }}</h2>
        <p class="type-body t-text-secondary" :role="card.pending ? 'status' : undefined">{{ card.body }}</p>
        <p v-if="card.fine" class="type-meta t-text-muted" data-testid="phone-price">{{ card.fine }}</p>
      </div>
    </div>
    <div v-if="card.action" class="space-y-2">
      <AppButton
        class="w-full sm:w-auto"
        :disabled="demoBlocked"
        :saving="saving"
        :data-phone-action="card.action.event"
        @click="card.action.event === 'turnOn' ? emit('turnOn') : emit('chooseNumber')"
      >
        {{ card.action.label }}
      </AppButton>
      <p v-if="demoBlocked" class="type-meta t-text-muted" data-testid="phone-demo-note">Add-ons can't be turned on in the demo.</p>
    </div>
  </section>
</template>
