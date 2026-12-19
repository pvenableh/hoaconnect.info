<script setup lang="ts">
/**
 * The launch letter (package 5.3a, spec-payments-onboarding §4.8): make the
 * kit, edit the board's words, read the checks, preview one household's letter
 * and email, and download every letter. 5.3b: email one preview to yourself and
 * send the kit; while HOA Connect is private the send reaches only the allowed
 * addresses and the counts say how many were held.
 * The routes decide who may do what; this shows their answer.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();

definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

interface LaunchAnswer {
  community: string;
  canWrite: boolean;
  privateTo: string[] | null;
  words: { subject: string; intro: string; signOff: string };
  kit: { id: string; asOf: string | null; households: number; lettersOnly: number; totalCents: number; previewedAt: string | null; changed: boolean; emailId: string | null } | null;
  checks: Array<{ id: string; level: "warn" | "info"; title: string; items: string[] }>;
  households: Array<{ memberId: string; names: string; units: string; toPayNowCents: number; letterOnly: boolean; hasCode: boolean }>;
  parts: number;
  send: { phase: string; startedAt: string | null; rows: number; queued: number; sent: number; failed: number; unknown: number; held: number; suppressed: number } | null;
}

const { selectedOrgId } = await useSelectedOrg();
// From the checklist while setting up, Back goes there (useSetupBack).
const back = useSetupBack("/admin/payments", "Payments");

const { data, error, refresh } = await useAsyncData(
  `launch-kit-${selectedOrgId.value}`,
  async () => (selectedOrgId.value ? await $fetch<LaunchAnswer>("/api/org/setup/launch-kit", { query: { orgId: selectedOrgId.value } }) : null),
  { watch: [selectedOrgId], server: false }
);
const errorWords = computed(() => failureReason(error.value, "Couldn't load the launch letter."));

useHead({ title: "Launch letter" });

const usd = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
const asOfWords = computed(() =>
  data.value?.kit?.asOf ? new Date(data.value.kit.asOf).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : ""
);

const words = reactive({ subject: "", intro: "", signOff: "" });
/** The server's words as last put in the fields. */
const taken = { subject: "", intro: "", signOff: "" };
watch(
  () => data.value?.words,
  (w) => {
    if (!w) return;
    // A reread after Email Me or Send must not wipe words typed but not saved.
    for (const k of ["subject", "intro", "signOff"] as const) if (words[k] === taken[k]) words[k] = w[k];
    Object.assign(taken, w);
  },
  { immediate: true }
);
// Another community's words replace these whatever was typed.
watch(selectedOrgId, () => Object.assign(taken, words), { flush: "sync" });
const changedWords = computed(() => {
  const w = data.value?.words;
  return !!w && (w.subject !== words.subject || w.intro !== words.intro || w.signOff !== words.signOff);
});

const saving = useSaving();
const run = (key: "make" | "words" | "mail" | "send", what: () => Promise<unknown>, done: string) =>
  saving.run(key, async () => {
    try {
      await what();
      // The fields' words are the server's now, as it keeps them.
      if (key === "make" || key === "words") Object.assign(taken, words);
      await refresh();
      toast.success(done);
    } catch (e: any) {
      toast.error(failureReason(e, "That did not work. Try again."));
    }
  });

const make = () =>
  run(
    "make",
    () => $fetch("/api/org/setup/launch-kit", { method: "POST", body: { orgId: selectedOrgId.value, ...(changedWords.value ? words : {}) } }),
    "The kit is ready"
  );
const save = () =>
  run(
    "words",
    () => $fetch(`/api/org/setup/launch-kit/${data.value!.kit!.id}`, { method: "PATCH", body: { ...words } }),
    "Saved. Preview the letter again."
  );

// --- Preview -----------------------------------------------------------------
const picked = ref("");
const pickedHousehold = computed(() => data.value?.households.find((h) => h.memberId === picked.value) ?? null);
const firstOwing = computed(() => data.value?.households.find((h) => h.toPayNowCents > 0) ?? data.value?.households[0]);
watch(
  firstOwing,
  (h) => {
    if (h && !data.value?.households.some((x) => x.memberId === picked.value)) picked.value = h.memberId;
  },
  { immediate: true }
);

/** Opened by hand: showing a letter marks the kit previewed. */
const shown = ref<{ memberId: string; pdf: string; email: { subject: string; html: string } | null } | null>(null);
const base = computed(() => `/api/org/setup/launch-kit/${data.value?.kit?.id}`);
async function preview() {
  if (!data.value?.kit || !picked.value) return;
  const memberId = picked.value;
  const query = `?memberId=${encodeURIComponent(memberId)}`;
  shown.value = { memberId, pdf: `${base.value}/letter.pdf${query}`, email: null };
  try {
    const email = await $fetch<{ subject: string; html: string }>(`${base.value}/email${query}`);
    if (shown.value?.memberId === memberId) shown.value = { ...shown.value, email };
  } catch (e: any) {
    toast.error(failureReason(e, "Couldn't draw the email."));
  }
}
// By what the words say: a reread brings the same ones in a new object.
watch([picked, () => data.value?.kit?.id, () => JSON.stringify(data.value?.words)], () => (shown.value = null));

/** Email Me This Preview: to the asker only; the server refuses an address private mode holds. */
const mailPreview = () =>
  run(
    "mail",
    () => $fetch(`${base.value}/preview-email`, { method: "POST", body: { memberId: picked.value } }),
    "Preview sent to your email"
  );

// --- Send --------------------------------------------------------------------
const emailed = computed(() => data.value?.households.filter((h) => !h.letterOnly).length ?? 0);
const sendBlocked = computed(() => {
  const kit = data.value?.kit;
  if (!kit) return "";
  if (kit.changed) return "Make the letters again first: the figures changed.";
  if (!kit.previewedAt) return "Preview a letter before sending.";
  if (!emailed.value) return "No household has an email address.";
  return "";
});
async function send() {
  const d = data.value;
  if (!d?.kit || sendBlocked.value) return;
  const lettersOnly = d.households.length - emailed.value;
  const ok = await confirm(
    d.privateTo
      ? {
          title: "HOA Connect is private",
          body: `This send goes only to ${d.privateTo.join(", ")}. Every other address is held, so owners get nothing until private mode is turned off.`,
          confirmLabel: "Send to Allowed Addresses Only",
        }
      : {
          title: `Send to ${emailed.value} households?`,
          body: `${emailed.value} households get the email${lettersOnly ? `; ${lettersOnly} get a letter only` : ""}. It can't be unsent.`,
          confirmLabel: `Send ${emailed.value} Emails`,
        }
  );
  if (!ok) return;
  await run("send", () => $fetch(`${base.value}/send`, { method: "POST", body: { clientKey: d.kit!.id } }), d.privateTo ? "Sent to the allowed addresses only" : "Sending");
}
const sendWords = computed(() => {
  const s = data.value?.send;
  if (!s) return "";
  const day = s.startedAt ? new Date(s.startedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
  return [
    day ? `Sent ${day}` : "Sending",
    `${s.rows} addresses`,
    s.held ? `${s.held} held (private)` : "",
    `${s.sent} sent`,
    s.queued ? `${s.queued} waiting` : "",
    s.failed ? `${s.failed} failed` : "",
    s.unknown ? `${s.unknown} not confirmed` : "",
    s.suppressed ? `${s.suppressed} not sent (bounced)` : "",
  ]
    .filter(Boolean)
    .join(" · ");
});
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Launch letter" :back-to="back.to" :back-label="back.label" />
      <PaymentTestModeBand :org-id="selectedOrgId" />

      <p v-if="error" role="alert" class="text-sm text-destructive">{{ errorWords }}</p>
      <div v-else-if="!data" class="space-y-4">
        <div class="river-skeleton h-24 w-full" />
        <div class="river-skeleton h-48 w-full" />
      </div>

      <template v-else>
        <p v-if="data.privateTo" class="ios-card p-4 text-sm t-text" data-testid="launch-private">
          <AppStatusDot tone="info" :label="`Private: email goes only to ${data.privateTo.join(', ')}`" />
        </p>

        <div v-if="!data.kit" class="ios-card p-4 space-y-3" data-testid="launch-empty">
          <AppEmptyState
            title="No letters yet"
            :description="
              data.households.length
                ? `One letter for each of ${data.households.length} households: what they owe, the first bill and a code to scan. Nothing is sent.`
                : 'No home has an owner yet. Add homes and owners first.'
            "
          />
          <div v-if="data.canWrite && data.households.length" class="flex justify-center">
            <AppButton type="button" :saving="saving.is('make')" saving-label="Making…" data-testid="launch-make" @click="make">Make the Letters</AppButton>
          </div>
        </div>

        <template v-else>
          <div class="space-y-1">
            <p class="text-sm t-text" data-testid="launch-facts">
              Figures as of {{ asOfWords }} · {{ data.kit.households }} households · {{ usd(data.kit.totalCents) }} to pay now
            </p>
            <p v-if="data.kit.changed" class="text-sm text-warning" role="status" data-testid="launch-changed">
              Figures have changed since these letters were made.
            </p>
            <p class="type-meta">A printed code works for 60 days. Make the letters again before each mailing.</p>
            <AppButton v-if="data.canWrite" type="button" variant="outline" :saving="saving.is('make')" saving-label="Making…" :disabled="saving.active.value" data-testid="launch-again" @click="make">Make It Again</AppButton>
          </div>

          <div class="grid gap-4 lg:grid-cols-2">
            <form :ref="saving.root" class="ios-card p-4 space-y-3 self-start" @submit.prevent="save">
              <p class="type-micro">Letter text</p>
              <label class="block space-y-1 text-sm">
                <span>Email subject</span>
                <AppInput v-model="words.subject" maxlength="150" :disabled="!data.canWrite" data-testid="launch-subject" />
              </label>
              <label class="block space-y-1 text-sm">
                <span>Opening words</span>
                <AppTextarea v-model="words.intro" rows="7" maxlength="1200" :disabled="!data.canWrite" data-testid="launch-intro" />
              </label>
              <label class="block space-y-1 text-sm">
                <span>Sign-off</span>
                <AppInput v-model="words.signOff" maxlength="80" :disabled="!data.canWrite" data-testid="launch-signoff" />
              </label>
              <AppButton v-if="data.canWrite" type="submit" variant="outline" :saving="saving.is('words')" :disabled="saving.active.value || !changedWords">Save</AppButton>
            </form>

            <div class="ios-card p-4 space-y-3 self-start">
              <p class="type-micro">Preview</p>
              <label class="block space-y-1 text-sm">
                <span>Household</span>
                <select v-model="picked" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="launch-household">
                  <option v-for="h in data.households" :key="h.memberId" :value="h.memberId">
                    {{ h.units }} · {{ h.names }} · {{ usd(h.toPayNowCents) }}
                  </option>
                </select>
              </label>
              <!-- A phone cuts the option off before its amount: say it under the picker too. -->
              <p v-if="pickedHousehold" class="type-meta tabular-nums" data-testid="launch-household-owed">
                {{ pickedHousehold.units }} · To pay now {{ usd(pickedHousehold.toPayNowCents) }}
              </p>
              <AppButton type="button" variant="outline" :disabled="!picked" data-testid="launch-preview" @click="preview">Preview a Letter</AppButton>
              <template v-if="shown">
                <a :href="shown.pdf" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center text-sm underline underline-offset-2">Open the letter (PDF)</a>
                <iframe :src="shown.pdf" title="Letter preview" class="hidden h-[560px] w-full rounded-md border md:block" data-testid="launch-letter-frame" />
                <template v-if="shown.email">
                  <p class="type-meta">Email: {{ shown.email.subject }}</p>
                  <iframe :srcdoc="shown.email.html" sandbox="" title="Email preview" class="h-[480px] w-full rounded-md border bg-white" data-testid="launch-email-frame" />
                  <AppButton v-if="data.canWrite" type="button" variant="outline" :saving="saving.is('mail')" saving-label="Sending…" :disabled="saving.active.value" data-testid="launch-mail-preview" @click="mailPreview">Email Me This Preview</AppButton>
                </template>
              </template>
            </div>
          </div>

          <section v-if="data.checks.length" class="space-y-2" data-testid="launch-checks">
            <p class="type-micro">Checks</p>
            <details v-for="c in data.checks" :key="c.id" class="ios-card p-3 text-sm">
              <summary class="cursor-pointer min-h-6">
                <AppStatusDot :tone="c.level === 'warn' ? 'warn' : 'neutral'" :label="c.title" />
              </summary>
              <ul class="mt-2 space-y-1 t-text-secondary">
                <li v-for="item in c.items" :key="item">{{ item }}</li>
              </ul>
            </details>
          </section>

          <div v-if="data.canWrite" class="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <AppButton
              v-for="part in data.parts"
              :key="part"
              as="a"
              :href="`${base}/letters.pdf?part=${part}`"
              target="_blank"
              rel="noopener"
              class="h-11 w-full sm:w-auto"
              data-testid="launch-download"
            >
              {{ data.parts > 1 ? `Download Letters, Part ${part}` : `Download ${data.kit.households} Letters (PDF)` }}
            </AppButton>
            <AppButton
              v-if="!data.kit.emailId"
              type="button"
              class="h-11 w-full sm:w-auto"
              :saving="saving.is('send')"
              saving-label="Sending…"
              :disabled="saving.active.value || !!sendBlocked"
              data-testid="launch-send"
              @click="send"
            >
              Send to {{ emailed }} Households
            </AppButton>
          </div>
          <p v-if="data.canWrite && !data.kit.emailId && sendBlocked" class="type-meta sm:text-right" data-testid="launch-send-blocked">{{ sendBlocked }}</p>
          <p v-if="data.send" class="text-sm t-text" role="status" data-testid="launch-sends">{{ sendWords }}</p>
        </template>
      </template>
    </PageContainer>
  </div>
</template>
