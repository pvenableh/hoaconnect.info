<!--
  PhoneLineVoice — "Voice" (docs/spec-phone-line.md §14.7): the standard voice,
  the four custom ones with a preview each, adding or removing the custom voice
  add-on, and the notice for prompts that fell back to the standard voice.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { ADDONS } from "#core/shared/billing/addons";
import { failureReason } from "#core/shared/failure-reason";
import type { PhoneState } from "#core/shared/phone/types";
import { VOICES, type VoiceKey } from "#core/shared/phone/voices";

type Line = NonNullable<PhoneState["line"]>;
const props = defineProps<{ line: Line; voiceOn: boolean; yearly?: boolean }>();
const emit = defineEmits<{ saved: [state: PhoneState] }>();

const api = usePhoneLine();
const { confirm } = useConfirm();
const saving = useSaving();
const retrying = useSaving();

const customVoices = VOICES.filter((v) => v.key !== "standard");
const price = computed(() => (props.yearly ? `$${ADDONS.phone_voice.yearlyPrice} a year` : `$${ADDONS.phone_voice.monthlyPrice} a month`));
const failedCount = computed(() => props.line.voice.failed.length);
const chosen = computed(() => (props.voiceOn ? props.line.voice.choice : "standard"));

// ---- Previews: one at a time, each kept once heard --------------------------
const playing = ref<VoiceKey | null>(null);
const previewDown = ref(false);
const blobs = new Map<VoiceKey, string>();
let audio: HTMLAudioElement | null = null;

function stop() {
  audio?.pause();
  audio = null;
  playing.value = null;
}
async function play(voice: VoiceKey) {
  if (playing.value === voice) return stop();
  stop();
  try {
    let url = blobs.get(voice);
    if (!url) {
      url = URL.createObjectURL(await api.preview(voice));
      blobs.set(voice, url);
    }
    previewDown.value = false;
    const el = new Audio(url);
    el.addEventListener("ended", () => {
      if (audio === el) stop();
    });
    audio = el;
    playing.value = voice;
    await el.play();
  } catch (e: any) {
    stop();
    if ((e?.statusCode ?? e?.data?.statusCode) === 503) previewDown.value = true;
    else toast.error(failureReason(e, "That voice couldn't play. Try again."));
  }
}
onBeforeUnmount(() => {
  stop();
  for (const url of blobs.values()) URL.revokeObjectURL(url);
});

// ---- Choosing ---------------------------------------------------------------
async function choose(voice: VoiceKey) {
  if (voice === chosen.value) return;
  if (voice !== "standard" && !props.voiceOn) {
    const ok = await confirm({
      title: "Add a custom voice?",
      body: `${price.value} is added to your subscription today. You can turn it off any time.`,
      confirmLabel: "Add custom voice",
    });
    if (!ok) return;
  }
  await saving.run(
    voice,
    async () => {
      try {
        if (voice !== "standard" && !props.voiceOn) await api.setAddon("phone_voice", true);
        const state = await api.patchLine({ voice });
        toast.success("Voice changed");
        emit("saved", state);
      } catch (e) {
        toast.error(failureReason(e, "We couldn't change the voice. Try again."));
        const again = await api.state().catch(() => null);
        if (again) emit("saved", again);
      }
    },
    { choice: voice },
  );
}

async function turnOff() {
  const ok = await confirm({
    title: "Go back to the standard voice?",
    body: "Your recordings are kept in case you turn it back on.",
    confirmLabel: "Turn off",
    destructive: true,
  });
  if (!ok) return;
  await saving.run("off", async () => {
    try {
      // The chosen voice stays saved (spec §11.3): calls use the standard one while the add-on is off.
      await api.setAddon("phone_voice", false);
      toast.success("Custom voice is off");
    } catch (e) {
      toast.error(failureReason(e, "We couldn't turn off the custom voice. Try again."));
    }
    const again = await api.state().catch(() => null);
    if (again) emit("saved", again);
  });
}

async function tryAgain() {
  await retrying.run(async () => {
    try {
      emit("saved", await api.renderVoice());
    } catch (e) {
      toast.error(failureReason(e, "We couldn't record them yet. Try again in a minute."));
    }
  });
}
</script>

<template>
  <section :ref="saving.root" class="space-y-4" aria-labelledby="phone-voice-title" data-testid="phone-voice">
    <h2 id="phone-voice-title" class="type-section t-text">Voice</h2>

    <div
      v-if="voiceOn && failedCount"
      class="flex items-start gap-3 rounded-xl t-bg-subtle p-3 sm:p-4"
      role="status"
      data-testid="phone-voice-failed"
    >
      <Icon name="lucide:triangle-alert" class="size-5 shrink-0 text-warning mt-0.5" aria-hidden="true" />
      <div class="min-w-0 flex-1 space-y-1">
        <p class="type-card t-text">Some lines are using the standard voice</p>
        <p class="type-meta t-text-secondary">We couldn't record {{ failedCount }} of them. Calls still work.</p>
        <AppButton variant="outline" size="sm" class="mt-1" :saving="retrying.is()" saving-label="Recording…" data-phone-retry-voice @click="tryAgain">Try again</AppButton>
      </div>
    </div>

    <AppGroupedList as="ul" aria-label="Voices">
      <li class="flex items-center gap-3 px-4 py-3" data-voice="standard">
        <div class="min-w-0 flex-1">
          <p class="type-card t-text">Standard voice</p>
          <p class="type-meta t-text-muted">Included. Call your number to hear it.</p>
        </div>
        <span v-if="chosen === 'standard'" class="type-meta t-text-secondary" data-voice-current>In use</span>
        <AppButton v-else variant="outline" size="sm" :saving="saving.is('standard')" saving-label="Saving…" data-voice-use="standard" @click="choose('standard')">Use</AppButton>
      </li>
    </AppGroupedList>

    <div class="space-y-2">
      <div v-if="!voiceOn" data-testid="phone-voice-offer">
        <h3 class="type-card t-text">Custom voice · {{ price }}</h3>
        <p class="type-meta t-text-muted">Listen first. Your greeting and menu are recorded in the voice you pick.</p>
      </div>
      <h3 v-else class="type-card t-text">Custom voice</h3>

      <AppGroupedList as="ul" aria-label="Custom voices">
        <li v-for="v in customVoices" :key="v.key" class="flex flex-wrap items-center gap-3 px-4 py-3" :data-voice="v.key">
          <p class="type-card t-text min-w-0 flex-1">{{ v.label }}</p>
          <AppButton variant="ghost" size="sm" :aria-label="`${playing === v.key ? 'Stop' : 'Play'} ${v.label}`" data-voice-play @click="play(v.key)">
            <Icon :name="playing === v.key ? 'lucide:square' : 'lucide:play'" class="size-4 mr-1.5" />
            {{ playing === v.key ? "Stop" : "Play" }}
          </AppButton>
          <span v-if="voiceOn && chosen === v.key" class="type-meta t-text-secondary" data-voice-current>In use</span>
          <AppButton
            v-else
            variant="outline"
            size="sm"
            :saving="saving.is(v.key)"
            saving-label="Recording your greeting and menu…"
            :data-voice-use="v.key"
            @click="choose(v.key)"
          >Use</AppButton>
        </li>
      </AppGroupedList>
      <p v-if="previewDown" role="status" class="type-meta t-text-muted" data-testid="phone-preview-down">Voice previews aren't available right now.</p>
    </div>

    <AppButton v-if="voiceOn" variant="outline" :saving="saving.is('off')" saving-label="Turning off…" data-phone-voice-off @click="turnOff">Turn off custom voice</AppButton>
  </section>
</template>
