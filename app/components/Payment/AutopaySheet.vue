<script setup lang="ts">
/**
 * The autopay sheet (docs/spec-payments-owner.md §4.4): how to pay, what it
 * pays, a monthly limit, and the exact words the owner agrees to. Turn On
 * Autopay is the authentication of that writing (Reg E 1005.10(b)).
 */
import { toast } from "vue-sonner";
import { authorizationMethodLabel, autopayAuthorizationText } from "#core/shared/billing/autopay-authorization";
import type { AutopayScope } from "#core/shared/billing/autopay";
import type { AutopayView } from "#core/shared/billing/autopay-view";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  open: boolean;
  orgId: string | null;
  /** The method just used, chosen when the sheet opens. */
  preselect?: string | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();

const changed = useState<number>("autopay-changed", () => 0);
const view = ref<AutopayView | null>(null);
const failed = ref(false);
/** A saved method's id, or "new:us_bank_account" / "new:card" while adding one. */
const choice = ref("");
const scope = ref<AutopayScope>("dues");
const limited = ref(false);
const limitText = ref("");
const saving = useSaving();
const error = ref<string | null>(null);

async function load() {
  view.value = await $fetch<AutopayView>("/api/org/money/autopay", { query: { orgId: props.orgId } });
}

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    view.value = null;
    failed.value = false;
    error.value = null;
    choice.value = "";
    try {
      await load();
      const v = view.value! as AutopayView;
      const methods = v.methods ?? [];
      choice.value = [props.preselect, v.method?.id].find((id) => methods.some((m) => m.id === id)) ?? methods[0]?.id ?? "";
      scope.value = v.scope ?? "dues";
      limited.value = !!v.ceilingCents;
      limitText.value = v.ceilingCents ? (v.ceilingCents / 100).toFixed(2) : "";
    } catch {
      failed.value = true;
    }
  },
  { immediate: true },
);

const methods = computed(() => view.value?.methods ?? []);
const chosen = computed(() => methods.value.find((m) => m.id === choice.value) ?? null);
const adding = computed(() => (choice.value.startsWith("new:") ? (choice.value.slice(4) as "us_bank_account" | "card") : null));
const ADD = [
  { method: "us_bank_account", label: "Add a bank account" },
  { method: "card", label: "Add a card" },
] as const;
const SCOPES = [
  { value: "dues", label: "Monthly dues and their late fees" },
  { value: "all", label: "Everything, including assessments" },
] as const;

/** Null = no limit; NaN = not an amount. */
const ceilingCents = computed<number | null>(() => {
  if (!limited.value) return null;
  const raw = limitText.value.replace(/[$,\s]/g, "");
  return /^\d+(\.\d{0,2})?$/.test(raw) && Number(raw) > 0 ? Math.round(Number(raw) * 100) : Number.NaN;
});
const limitError = computed(() => (limited.value && limitText.value && Number.isNaN(ceilingCents.value) ? "Enter an amount, like 500.00." : null));

const agreement = computed(() =>
  chosen.value
    ? autopayAuthorizationText({
        orgName: view.value?.orgName || "your association",
        scope: scope.value,
        ceiling: ceilingCents.value && !Number.isNaN(ceilingCents.value) ? ceilingCents.value / 100 : null,
        methodLabel: authorizationMethodLabel(chosen.value),
      })
    : null,
);
const canSave = computed(() => !!chosen.value && !Number.isNaN(ceilingCents.value));

async function added(id: string) {
  await load();
  choice.value = id;
}

async function turnOn() {
  if (!canSave.value) return;
  await saving.run(async () => {
    error.value = null;
    try {
      await $fetch("/api/org/money/autopay", {
        method: "POST",
        body: { orgId: props.orgId, methodId: choice.value, scope: scope.value, ceilingCents: ceilingCents.value },
      });
      toast.success("Autopay is on. We emailed you a copy.");
      changed.value++;
      emit("saved");
      emit("close");
    } catch (err: any) {
      error.value = failureReason(err, "Autopay could not be turned on. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Autopay" :confirm-discard="false" close-button :detents="['large']" @update:open="(v: boolean) => !v && emit('close')">
    <div :ref="saving.root" class="space-y-4" data-testid="autopay-sheet">
      <PaymentTestModeBand :org-id="orgId" />
      <p v-if="failed" class="text-sm t-text-muted">Autopay could not be loaded. Close and try again.</p>
      <div v-else-if="!view" class="space-y-2" aria-busy="true">
        <div v-for="i in 3" :key="i" class="river-skeleton h-12 w-full rounded-lg" />
      </div>
      <p v-else-if="!view.eligible" class="text-sm t-text-muted">Autopay is not available here yet.</p>
      <template v-else>
        <div class="space-y-2">
          <p id="autopay-with" class="type-micro t-text-muted px-1">Pay with</p>
          <AppGroupedList role="radiogroup" aria-labelledby="autopay-with">
            <!-- allow-raw-button: a whole method row as one 44px radio -->
            <button
              v-for="m in methods"
              :key="m.id"
              type="button"
              role="radio"
              :aria-checked="choice === m.id"
              class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
              data-testid="autopay-method"
              @click="choice = m.id"
            >
              <Icon :name="choice === m.id ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="choice === m.id ? 't-text-accent' : 't-text-muted'" />
              <span class="min-w-0 flex-1">
                <span class="type-card block">{{ m.label }}</span>
                <span class="type-meta block">{{ [m.type === "card" ? "Card" : "Bank", m.fee].filter(Boolean).join(" · ") }}</span>
              </span>
            </button>
            <!-- allow-raw-button: a whole method row as one 44px radio -->
            <button
              v-for="o in ADD"
              :key="o.method"
              type="button"
              role="radio"
              :aria-checked="adding === o.method"
              class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
              :data-testid="`autopay-add-${o.method}`"
              @click="choice = `new:${o.method}`"
            >
              <Icon :name="adding === o.method ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="adding === o.method ? 't-text-accent' : 't-text-muted'" />
              <span class="min-w-0 flex-1">
                <span class="type-card block">{{ o.label }}</span>
                <span v-if="view.newFees" class="type-meta block">{{ view.newFees[o.method] }}</span>
              </span>
            </button>
          </AppGroupedList>
          <PaymentAutopayAddMethod v-if="adding && orgId" :key="adding" :org-id="orgId" :method="adding" @added="added" />
        </div>

        <div class="space-y-2">
          <p id="autopay-scope" class="type-micro t-text-muted px-1">What it pays</p>
          <AppGroupedList role="radiogroup" aria-labelledby="autopay-scope">
            <!-- allow-raw-button: a whole row as one 44px radio -->
            <button
              v-for="s in SCOPES"
              :key="s.value"
              type="button"
              role="radio"
              :aria-checked="scope === s.value"
              class="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left"
              :data-testid="`autopay-scope-${s.value}`"
              @click="scope = s.value"
            >
              <Icon :name="scope === s.value ? 'lucide:circle-dot' : 'lucide:circle'" class="h-5 w-5 shrink-0" :class="scope === s.value ? 't-text-accent' : 't-text-muted'" />
              <span class="type-card">{{ s.label }}</span>
            </button>
          </AppGroupedList>
        </div>

        <div class="space-y-2">
          <p class="type-micro t-text-muted px-1">Monthly limit</p>
          <AppGroupedList>
            <div class="flex min-h-11 items-center justify-between gap-3 px-4 py-2">
              <span id="autopay-limit-label" class="type-card">Set a monthly limit</span>
              <AppSwitch v-model="limited" aria-labelledby="autopay-limit-label" />
            </div>
            <div v-if="limited" class="space-y-2 px-4 py-3">
              <div class="flex items-center gap-2">
                <span class="t-text-secondary" aria-hidden="true">$</span>
                <AppInput v-model="limitText" inputmode="decimal" autocomplete="off" class="h-11 flex-1" aria-label="Monthly limit in dollars" data-testid="autopay-limit" />
              </div>
              <p v-if="limitError" class="text-sm text-destructive" role="alert">{{ limitError }}</p>
              <p class="text-sm t-text-secondary">If autopay in a month would pass this, nothing is charged and we tell you.</p>
            </div>
          </AppGroupedList>
        </div>

        <div class="space-y-2">
          <p class="type-micro t-text-muted px-1">What you agree to</p>
          <p v-if="agreement" class="px-1 text-sm t-text-secondary" data-testid="autopay-agreement">{{ agreement }}</p>
          <p v-else class="px-1 text-sm t-text-muted">Choose how to pay to read the agreement.</p>
          <p class="px-1 text-sm t-text-muted">We'll email you a copy.</p>
        </div>
        <p v-if="error" class="text-sm text-destructive" role="alert" data-testid="autopay-error">{{ error }}</p>
      </template>
    </div>

    <template v-if="view?.eligible" #footer>
      <AppButton type="button" class="h-11 w-full" :saving="saving.is()" saving-label="Turning On…" :disabled="!canSave" data-testid="autopay-turn-on" @click="turnOn">
        Turn On Autopay
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
