<script setup lang="ts">
/**
 * Setup › Phone line (docs/spec-phone-line.md §14): admins give the community
 * its own number, set the menu callers hear, choose a voice, and read the call
 * list. One screen shows at a time (§14.2): loading, failed, the five "off"
 * and four "on, not ready" states, or the full page (§14.3).
 *
 * Two different actions end the line and the page keeps them apart: *Release
 * this number* gives the number back for good (the add-on stays on); *Turn off
 * phone line* stops calls and holds the number for 30 days.
 */
import { toast } from "vue-sonner";
import { dayWords, phoneScreen } from "#core/app/composables/usePhoneLine";
import { ADDONS } from "#core/shared/billing/addons";
import { failureReason } from "#core/shared/failure-reason";
import { HOLD_DAYS } from "#core/shared/phone/limits";
import type { PhoneEntry, PhoneState } from "#core/shared/phone/types";

const api = usePhoneLine();
const { confirm, prompt } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId, currentOrg } = await useSelectedOrg();

const state = ref<PhoneState | null>(null);
const failed = ref(false);
const screen = computed(() => phoneScreen(state.value, failed.value));
const line = computed(() => state.value?.line ?? null);
const yearly = computed(() => ["yearly", "year", "annual"].includes(String((currentOrg.value?.organization as any)?.billing_cycle ?? "")));
const voiceOn = computed(() => state.value?.addons.phone_voice === true);

/** `quiet` re-reads keep what is on screen; only the first read shows the skeleton. */
async function load() {
  try {
    state.value = await api.state();
    failed.value = false;
  } catch {
    if (!state.value) failed.value = true;
  }
}
async function retry() {
  failed.value = false;
  await load();
}
onMounted(load);

// A number being set up is re-read every 5 seconds, for a minute.
let timer: ReturnType<typeof setInterval> | null = null;
let ticks = 0;
function stopPolling() {
  if (timer) clearInterval(timer);
  timer = null;
}
watch(
  screen,
  (s) => {
    stopPolling();
    if (s !== "pending") return;
    ticks = 0;
    timer = setInterval(async () => {
      ticks += 1;
      await load();
      if (ticks >= 12) stopPolling();
    }, 5000);
  },
  { immediate: true },
);
onBeforeUnmount(stopPolling);

function take(next: PhoneState | null | undefined) {
  if (next) state.value = next;
}

// ── Turning the add-on on and off ───────────────────────────────────────────
const switching = useSaving();
const priceWords = computed(() => (yearly.value ? `$${ADDONS.phone_line.yearlyPrice} a year` : `$${ADDONS.phone_line.monthlyPrice} a month`));

async function turnOn() {
  const ok = await confirm({
    title: "Turn on the phone line?",
    body: `${priceWords.value} is added to your subscription today, for the part of the ${yearly.value ? "year" : "month"} that's left.`,
    confirmLabel: "Turn on",
  });
  if (!ok) return;
  await switching.run("on", async () => {
    try {
      await api.setAddon("phone_line", true);
      toast.success("Phone line is on");
    } catch (e) {
      toast.error(failureReason(e, "We couldn't turn on the phone line. Try again."));
    }
    await load();
  });
}

async function turnOff() {
  const number = line.value?.numberLabel;
  const ok = await confirm({
    title: "Turn off the phone line?",
    body:
      `Calls stop right away. We'll hold ${number ?? "your number"} for ${HOLD_DAYS} days, then release it. You won't be charged after today.` +
      (voiceOn.value ? " This turns off the custom voice too." : ""),
    confirmLabel: "Turn off",
    destructive: true,
  });
  if (!ok) return;
  await switching.run("off", async () => {
    try {
      const res = await api.setAddon("phone_line", false);
      const until = dayWords(res.held);
      toast.success(until ? `Phone line is off. Your number is held until ${until}.` : "Phone line is off");
    } catch (e) {
      toast.error(failureReason(e, "We couldn't turn off the phone line. Try again."));
    }
    await load();
  });
}

// ── Releasing the number ─────────────────────────────────────────────────────
async function release() {
  const l = line.value;
  if (!l?.number || !l.numberLabel) return;
  const full = l.number;
  const last4 = full.slice(-4);
  const done = await prompt({
    title: `Release ${l.numberLabel}?`,
    body: "Your community loses this number for good and someone else can take it. This can't be undone. The phone line add-on stays on, so you can choose another number.",
    label: "Type the last four digits of the number to confirm",
    placeholder: last4.replace(/\d/g, "0"),
    confirmLabel: "Release number",
    destructive: true,
    required: true,
    maxLength: 4,
    save: async (text) => {
      if (text.trim() !== last4) throw new Error("Those aren't the last four digits of this number.");
      try {
        take(await api.release(full));
      } catch (e) {
        throw new Error(failureReason(e, "We couldn't release the number. Nothing has changed. Try again."), { cause: e });
      }
    },
  });
  if (done !== null) toast.success("Number released");
}

// ── Show on website ──────────────────────────────────────────────────────────
const siteSaving = useSaving({ rows: true });
async function setShowOnSite(next: boolean) {
  await siteSaving.run(
    "site",
    async () => {
      try {
        take(await api.patchLine({ showOnSite: next }));
        toast.success("Saved");
      } catch (e) {
        toast.error(failureReason(e, "We couldn't save that. Try again."));
      }
    },
    { choice: next },
  );
}

// ── Sheets ───────────────────────────────────────────────────────────────────
const numberOpen = ref(false);
const choiceOpen = ref(false);
const editing = ref<PhoneEntry | null>(null);
function addChoice() {
  editing.value = null;
  choiceOpen.value = true;
}
function editChoice(e: PhoneEntry) {
  editing.value = e;
  choiceOpen.value = true;
}
async function onChoiceSaved(entries: PhoneEntry[]) {
  if (state.value) state.value = { ...state.value, entries };
  await load();
}
async function onBought(next: PhoneState) {
  state.value = next;
  await nextTick();
  document.getElementById("phone-menu")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

const areaCode = computed(() => {
  const n = line.value?.number ?? "";
  return /^\+1\d{10}$/.test(n) ? n.slice(2, 5) : null;
});
const timeZone = computed(() => line.value?.quiet.timeZone ?? "America/New_York");
const showCalls = computed(() => screen.value === "active" || screen.value === "off_held" || screen.value === "off_gone");

useHead({ title: "Phone line" });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/settings')"
        back-label="Settings"
        title="Phone line"
        description="Your community's number, its menu and voicemails."
      />

      <div v-if="screen === 'loading'" class="space-y-3" role="status" aria-label="Loading your phone line" data-screen="loading">
        <Skeleton v-for="n in 4" :key="n" class="h-16 w-full rounded-xl" />
      </div>

      <div v-else-if="screen === 'failed'" class="ios-card" data-screen="failed">
        <AppEmptyState icon="lucide:phone-off" title="We couldn't load your phone line." size="sm">
          <template #actions><AppButton variant="outline" data-phone-retry @click="retry">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else-if="state && screen !== 'active'">
        <PhoneLineStateCard
          :screen="screen"
          :state="state"
          :yearly="yearly"
          :saving="switching.is('on')"
          @turn-on="turnOn"
          @choose-number="numberOpen = true"
        />
        <section v-if="showCalls" class="space-y-3" aria-labelledby="phone-calls-title">
          <h2 id="phone-calls-title" class="type-section t-text">Calls</h2>
          <PhoneLineCalls scope="admin" />
        </section>
      </template>

      <div v-else-if="state && line" class="space-y-6" data-screen="active">
        <PhoneLineHeader :state="state" />
        <PhoneLineNotices :state="state" @add-choice="addChoice" />
        <PhoneLineMenu :entries="state.entries" @add="addChoice" @edit="editChoice" />
        <PhoneLineGreeting :line="line" @saved="take" />
        <PhoneLineVoice :line="line" :voice-on="voiceOn" :yearly="yearly" @saved="take" />

        <section class="space-y-3" aria-labelledby="phone-calls-title">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="phone-calls-title" class="type-section t-text">Calls</h2>
            <NuxtLink :to="buildOrgPath('/voicemail')" class="type-meta underline underline-offset-2 t-text-secondary" data-phone-voicemail-link>
              Open your voicemail
            </NuxtLink>
          </div>
          <PhoneLineCalls scope="admin" />
        </section>

        <PhoneLineUsage :state="state" />

        <section class="space-y-3" aria-labelledby="phone-number-title" data-testid="phone-number-section">
          <h2 id="phone-number-title" class="type-section t-text">Number</h2>
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <Label for="phone-show-site" class="type-card">Show this number on your website and board page</Label>
              <p class="type-meta t-text-muted">It replaces the phone number shown there now.</p>
            </div>
            <AppSwitch
              id="phone-show-site"
              :model-value="siteSaving.choice('site', line.showOnSite)"
              :disabled="siteSaving.is('site')"
              @update:model-value="setShowOnSite"
            />
          </div>

          <AppGroupedList as="ul" aria-label="End the phone line">
            <li class="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="phone-release-row">
              <div class="min-w-0 flex-1 basis-56">
                <p class="type-card t-text">Release this number</p>
                <p class="type-meta t-text-muted">Gives {{ line.numberLabel }} back for good. The phone line stays on and your menu is kept.</p>
              </div>
              <AppButton variant="outline" data-phone-release @click="release">Release this number</AppButton>
            </li>
            <li class="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="phone-off-row">
              <div class="min-w-0 flex-1 basis-56">
                <p class="type-card t-text">Turn off phone line</p>
                <p class="type-meta t-text-muted">Stops calls and billing. Your number is held for {{ HOLD_DAYS }} days.</p>
              </div>
              <AppButton variant="outline" :saving="switching.is('off')" saving-label="Turning off…" data-phone-off @click="turnOff">Turn off phone line</AppButton>
            </li>
          </AppGroupedList>
        </section>
      </div>
    </PageContainer>

    <PhoneLineNumberSheet v-model:open="numberOpen" :area-code="areaCode" @bought="onBought" @unfinished="load" />
    <PhoneLineChoiceSheet
      v-model:open="choiceOpen"
      :entry="editing"
      :entries="state?.entries ?? []"
      :org-id="selectedOrgId ?? ''"
      :time-zone="timeZone"
      @saved="onChoiceSaved"
    />
  </div>
</template>
