<!--
  Ways to pay (docs/spec-payment-options.md §6.1). One component for three doors:
  Setup › Ways to pay (admin), /admin/ways-to-pay (board seats, read) and
  /manage/ways-to-pay (a billing manager). What each person may do comes from the
  route's `access`, not from the door.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";
import { toast } from "vue-sonner";
import { METHOD_NAMES, SETUP_NAMES, type PayMethodKey } from "#core/shared/payments/options";
import { ownerPaysWords, onlineFeeLine } from "#core/shared/payments/fee-examples";
import { dollars } from "#core/shared/payments/ways";
import type { PayToView, WaysSettings } from "./ways-settings";

const props = withDefaults(defineProps<{ backTo?: string; backLabel?: string }>(), { backTo: "/admin/settings", backLabel: "Settings" });

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const saving = useSaving();

const { data, status, error, refresh } = await useAsyncData<WaysSettings | null>(
  () => `ways-to-pay-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? $fetch<WaysSettings>("/api/org/money/ways-to-pay", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId], default: () => null },
);
const pending = useFirstLoad(() => status.value === "pending" || status.value === "idle");
const off = computed(() => (error.value as any)?.data?.data?.reason === "payment_options_not_ready" || (error.value as any)?.statusCode === 503);

const settings = computed(() => data.value);
const instructions = ref("");
watch(settings, (s) => (instructions.value = s?.instructions ?? ""), { immediate: true });
useUnsavedWork().guardUnsaved(computed(() => !!settings.value && instructions.value !== (settings.value.instructions ?? "")));

const qbOn = useQuickbooksPush();
type MethodRow = { key: PayMethodKey; sentence: string; fee: string; editable?: boolean };
const METHODS = computed<MethodRow[]>(() => {
  const rows: MethodRow[] = [
    { key: "zelle", sentence: "Members send it from their bank's app.", fee: "No fee", editable: true },
    { key: "check", sentence: "Mailed or dropped off.", fee: "No fee", editable: true },
    { key: "bill_pay", sentence: "The member's bank mails or sends it.", fee: "No fee", editable: true },
    { key: "online", sentence: "Card or bank, on the bill.", fee: settings.value ? onlineFeeLine(settings.value.feeExamples, settings.value.feePayer) : "" },
    { key: "quickbooks_link", sentence: "The link on a QuickBooks invoice.", fee: "Set in QuickBooks" },
    { key: "external", sentence: "A lockbox or your management company's site.", fee: "Set by them", editable: true },
  ];
  return rows.filter((m) => qbOn || m.key !== "quickbooks_link");
});

const sheet = ref(false);
const account = ref<PayToView | null>(null);
const wizard = ref(false);
const changing = ref(false);
const dropNext = () =>
  saving.run(async () => {
    try {
      await $fetch("/api/org/money/setup/next", { method: "DELETE", query: { orgId: selectedOrgId.value } });
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't cancel that"));
    }
  });
const external = ref(false);
const extForm = ref({ label: "", url: "", instructions: "" });

function editAccount(a: PayToView | null) {
  account.value = a;
  sheet.value = true;
}
function editMethod(key: PayMethodKey) {
  if (key === "external") {
    const e = settings.value?.options.external;
    extForm.value = { label: e?.label ?? "", url: e?.url ?? "", instructions: e?.instructions ?? "" };
    external.value = true;
  } else editAccount(settings.value?.payTo.find((a) => a.is_default) ?? null);
}

async function patch(body: Record<string, unknown>, failed: string) {
  await saving.run(async () => {
    try {
      await $fetch("/api/org/money/ways-to-pay", { method: "PATCH", body: { orgId: selectedOrgId.value, ...body } });
      await refresh();
      external.value = false;
    } catch (e: any) {
      toast.error(failureReason(e, failed));
    }
  });
}

const feeChoices = computed(() => {
  const s = settings.value;
  if (!s) return [];
  const e = s.feeExamples;
  return [
    { value: "owner", title: "The owner pays", text: ownerPaysWords(e) },
    { value: "community", title: "The community pays", text: "Owners pay exactly what they owe." },
    ...(s.rules.ownerCardFeeOffered ? [{ value: "owner_card", title: "The owner pays on card only", text: `On a ${dollars(e.billCents)} bill: nothing by bank, ${dollars(e.cardCents)} by card.` }] : []),
  ];
});
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath(props.backTo)"
        :back-label="props.backLabel"
        title="Ways to Pay"
        description="How members can pay, and where the money is sent."
      >
        <template #actions><GuidePanel screen="ways-to-pay" /></template>
      </AppPageHeader>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading ways to pay" /></div>
      <div v-else-if="off" class="ios-card" data-testid="ways-off">
        <AppEmptyState icon="lucide:hand-coins" title="Ways to pay isn't switched on yet" description="It will appear here once the update is finished." size="sm" />
      </div>
      <div v-else-if="error || !settings" class="ios-card">
        <AppEmptyState icon="lucide:hand-coins" title="Ways to pay isn't available" description="Try again in a moment." size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <section class="ios-card p-4 flex flex-wrap items-center justify-between gap-2" data-testid="ways-setup">
          <template v-if="settings.chosen">
            <p class="font-medium">{{ SETUP_NAMES[settings.setup] }}</p>
            <AppButton v-if="settings.access.admin" type="button" size="sm" variant="outline" @click="changing = true">Change</AppButton>
            <p v-if="settings.next" class="type-meta w-full">
              Changes to {{ SETUP_NAMES[settings.next.to] }} on {{ settings.next.start }}.
              <ActionButton v-if="settings.access.admin" link @click="dropNext">Cancel the change</ActionButton>
            </p>
          </template>
          <template v-else>
            <p class="font-medium">Three questions set this up</p>
            <AppButton v-if="settings.access.admin" type="button" size="sm" @click="wizard = true">Start</AppButton>
            <p v-else class="type-meta">An admin starts it.</p>
          </template>
        </section>

        <section class="space-y-2" aria-labelledby="ways-methods">
          <h2 id="ways-methods" class="type-meta px-4">Methods</h2>
          <p v-if="settings.lateFeeProblem" role="alert" class="text-sm text-destructive px-4">{{ settings.lateFeeProblem }}</p>
          <ul class="grid gap-3 md:grid-cols-2">
            <WaysToPayMethodCard
              v-for="m in METHODS"
              :key="m.key"
              :name="METHOD_NAMES[m.key]"
              :sentence="m.sentence"
              :fee="m.fee"
              :on="settings.options.methods[m.key]"
              :problem="settings.problems[m.key]"
              :disabled="!settings.access.methods || saving.active.value"
              :editable="!!m.editable && (m.key === 'external' ? settings.access.methods : settings.access.admin)"
              @toggle="(v: boolean) => patch({ methods: { [m.key]: v } }, 'Couldn\'t save that')"
              @edit="editMethod(m.key)"
            />
          </ul>
          <GuideHint id="methods-live" />
        </section>

        <section class="space-y-2" aria-labelledby="ways-where">
          <h2 id="ways-where" class="type-meta px-4">Where the money is sent</h2>
          <WaysToPayToList :settings="settings" @edit="editAccount" />
        </section>

        <section class="space-y-2" aria-labelledby="ways-fee">
          <h2 id="ways-fee" class="type-meta px-4">Who pays the online fee</h2>
          <div class="ios-card p-4 space-y-3" role="radiogroup" aria-label="Who pays the online fee">
            <label v-for="c in feeChoices" :key="c.value" class="flex items-start gap-3 text-sm">
              <input
                type="radio"
                name="fee-payer"
                class="mt-1"
                :value="c.value"
                :checked="settings.feePayer === c.value"
                :disabled="!settings.access.methods || saving.active.value"
                @change="patch({ feePayer: c.value }, 'Couldn\'t save that')"
              />
              <span><span class="font-medium">{{ c.title }}</span><span class="block type-meta">{{ c.text }}</span></span>
            </label>
            <p v-if="!settings.rules.ownerCardFeeOffered" class="type-meta">A card-only fee isn't offered to Florida communities until the law on card fees is settled.</p>
          </div>
          <GuideHint id="fee-payer" />
        </section>

        <section class="space-y-2" aria-labelledby="ways-more">
          <h2 id="ways-more" class="type-meta px-4">Anything else members should know</h2>
          <AppTextarea v-model="instructions" rows="3" maxlength="2000" :disabled="!settings.access.methods" aria-labelledby="ways-more" />
          <AppButton
            v-if="settings.access.methods && instructions !== (settings.instructions ?? '')"
            type="button"
            size="sm"
            :saving="saving.active.value"
            saving-label="Saving…"
            @click="patch({ instructions }, 'Couldn\'t save the note')"
          >
            Save
          </AppButton>
        </section>

        <GuideHandoffButtons />

        <WaysToPayFiles v-if="settings.access.admin" :key="settings.setup" :org-id="selectedOrgId ?? ''" :setup="settings.setup" />

        <WaysToPayCopySetup v-if="settings.access.admin && settings.chosen" :org-id="selectedOrgId ?? ''" />

        <WaysToPayMemberPreview :settings="settings" :instructions="instructions" />

        <WaysToPayToSheet v-model:open="sheet" :org-id="selectedOrgId ?? ''" :settings="settings" :account="account" @saved="refresh()" />
        <WaysToPaySetupWizard v-model:open="wizard" :org-id="selectedOrgId ?? ''" @saved="refresh()" />
        <WaysToPayChangeSetup v-model:open="changing" :org-id="selectedOrgId ?? ''" :current="settings.setup" :next="settings.next" @saved="refresh()" />
        <AppBottomSheet v-model:open="external" title="Payment Site" size="md">
          <form class="space-y-3" @submit.prevent="patch({ external: { ...extForm, url: extForm.url || null, instructions: extForm.instructions || null } }, 'Couldn\'t save the payment site')">
            <div class="space-y-1.5"><Label for="extLabel">Name</Label><AppInput id="extLabel" v-model="extForm.label" maxlength="60" /></div>
            <div class="space-y-1.5"><Label for="extUrl">Link (https)</Label><AppInput id="extUrl" v-model="extForm.url" type="url" maxlength="300" /></div>
            <div class="space-y-1.5"><Label for="extHow">Instructions</Label><AppTextarea id="extHow" v-model="extForm.instructions" rows="4" maxlength="600" /></div>
            <AppButton type="submit" :saving="saving.active.value" saving-label="Saving…">Save</AppButton>
          </form>
        </AppBottomSheet>
      </template>
    </PageContainer>
  </div>
</template>
