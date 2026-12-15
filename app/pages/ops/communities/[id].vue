<script setup lang="ts">
// Operator console: one community (plan §5, Phases 1 and 2). People are the
// customer contacts; residents are counts only (plan §3). Billing is read live
// from Stripe. Actions (App Admin only) sit where their subject is: refund on a
// charge, cancel/resume/portal on the billing card, trial and free on the
// status line. Each asks for a reason and a confirmation, and is logged.
import { failureReason } from "#core/shared/failure-reason";
import { TRIAL_MAX_DAYS } from "#core/shared/ops/actions";
import { PREVIEW_ROLES } from "#core/shared/ops/view-as";
import { BILLING_ROLE, BOARD_TITLE, money, relativeDays, shortDate } from "#core/shared/ops/format";
import { MANAGER_GRANT_KEYS, grantLabel } from "#core/shared/transition/grants";
import { MODULE_GROUPS } from "#core/app/composables/useModules";
import { featureState } from "#core/shared/features/feature-state";

definePageMeta({ middleware: ["auth"], layout: "auth" });

const route = useRoute();
const id = computed(() => String(route.params.id));
const { data, pending, error, refresh } = await useFetch<any>(() => `/api/ops/communities/${id.value}`);

const c = computed(() => data.value?.community ?? null);
const people = computed(() => data.value?.people ?? null);
const billing = computed(() => data.value?.billing ?? null);
const activity = computed(() => data.value?.activity ?? null);
const links = computed(() => data.value?.links ?? null);

useHead({ title: () => `${c.value?.name ?? "Community"} · Operations` });

const bandMismatch = computed(
  () => !!billing.value?.band && !!billing.value?.bandForUnits && billing.value.band.slug !== billing.value.bandForUnits.slug
);

// ── Actions ─────────────────────────────────────────────────────────────────
const { canOps } = useRoles();
const canWrite = computed(() => canOps("billing.write"));
/** No actions on objects from the other Stripe mode (a live customer on localhost). */
const canAct = computed(() => canWrite.value && !billing.value?.otherMode);
const sub = computed(() => billing.value?.subscription ?? null);
const isFree = computed(() => c.value?.status === "free");
const canTrial = computed(
  () => canAct.value && !c.value?.billingAccount && !["active", "past_due"].includes(c.value?.subscriptionStatus ?? "")
);
/** Whose bill an action touches: the agency's, for an agency-billed community. */
const whose = computed(() => (c.value?.billingAccount ? `${c.value.billingAccount.name}'s` : `${c.value?.name}'s`));

type Action = "feature" | "cancel" | "resume" | "trial" | "comp" | "portal" | "reband" | "contact" | "welcome" | "receipt" | "viewas";
const action = ref<Action | null>(null);
const actionOpen = computed({
  get: () => !!action.value,
  set: (v: boolean) => {
    if (!v) action.value = null;
  },
});
const cancelWhen = ref<"period_end" | "now">("period_end");
const bandSlug = ref("");
// Billing contact, welcome email, receipt, and "view as" (plan §5).
const canSupport = computed(() => canOps("support"));
// Feature locks (calm shell P3b): a locked feature reads as off for the community.
const canLock = computed(() => canOps("features.write"));
const featureOrg = computed(() => ({ modules: data.value?.features?.modules, feature_locks: data.value?.features?.locks }));
const featureRows = computed(() =>
  MODULE_GROUPS.flatMap((g) =>
    g.modules.map((m) => ({ ...m, group: g.label, state: featureState(featureOrg.value, m.key) }))
  )
);
const featureTarget = ref<{ key: string; label: string; locked: boolean } | null>(null);
function startFeature(row: { key: string; label: string }, lock: boolean) {
  featureTarget.value = { key: row.key, label: row.label, locked: lock };
  start("feature");
}
const contactEmail = ref("");
const contactName = ref("");
const welcomeTo = ref<any>(null);
const receiptCharge = ref<any>(null);
const receiptEmail = ref("");
const viewRole = ref("tenant");
const viewTitle = ref("president");
const viewGrants = ref<string[]>(["inquiries"]);
const preview = ref<any>(null);
const bandChoices = computed(() => (billing.value?.bands ?? []).filter((b: any) => !b.contactOnly));
const currentBand = computed(() => sub.value?.bandSlug ?? billing.value?.band?.slug ?? null);
const trialEndsOn = ref("");
const dayAfter = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const trialMax = computed(() => dayAfter(new Date().toISOString(), TRIAL_MAX_DAYS));

function start(next: Action) {
  if (next === "cancel") cancelWhen.value = "period_end";
  if (next === "contact") {
    contactEmail.value = billing.value?.customer?.email ?? "";
    contactName.value = billing.value?.customer?.name ?? "";
  }
  if (next === "receipt") receiptEmail.value = billing.value?.customer?.email ?? "";
  if (next === "reband") bandSlug.value = billing.value?.bandForUnits?.slug && billing.value.bandForUnits.slug !== currentBand.value ? billing.value.bandForUnits.slug : "";
  if (next === "trial") {
    const from = c.value?.trialEndsAt && c.value.trialEndsAt > new Date().toISOString() ? c.value.trialEndsAt : new Date().toISOString();
    const proposed = dayAfter(from, 14);
    trialEndsOn.value = proposed > trialMax.value ? trialMax.value : proposed;
  }
  action.value = next;
}

function startWelcome(p: any) {
  welcomeTo.value = p;
  start("welcome");
}
function startReceipt(ch: any) {
  receiptCharge.value = ch;
  start("receipt");
}

const refundOpen = ref(false);
const refundCharge = ref<any>(null);
function startRefund(ch: any) {
  refundCharge.value = ch;
  refundOpen.value = true;
}

const actionProps = computed(() => {
  const name = c.value?.name ?? "this community";
  switch (action.value) {
    case "feature": {
      const t = featureTarget.value;
      if (!t) return null;
      return {
        title: t.locked ? `Lock ${t.label}` : `Unlock ${t.label}`,
        description: t.locked
          ? "The community loses this feature and its admins cannot switch it back on. The reason is shown to its admins."
          : "The community's own switch decides again.",
        endpoint: `/api/ops/communities/${id.value}/feature-lock`,
        submitLabel: t.locked ? "Lock" : "Unlock",
        destructive: t.locked,
        body: () => ({ key: t.key, locked: t.locked }),
        confirmation: () => ({
          title: `${t.locked ? "Lock" : "Unlock"} ${t.label} for ${name}?`,
          confirmLabel: t.locked ? "Lock" : "Unlock",
        }),
        doneMessage: () => (t.locked ? "Locked." : "Unlocked."),
      };
    }
    case "cancel":
      return {
        title: "Cancel the subscription",
        description: c.value?.billingAccount
          ? `This is ${c.value.billingAccount.name}'s subscription. It covers every community on that billing account.`
          : undefined,
        endpoint: `/api/ops/communities/${id.value}/cancel`,
        submitLabel: "Cancel subscription",
        destructive: true,
        body: () => ({ when: cancelWhen.value }),
        confirmation: () =>
          cancelWhen.value === "now"
            ? { title: `Cancel ${whose.value} subscription now?`, body: "It ends today and nothing is refunded. Refund the last charge separately if that's owed.", confirmLabel: "Cancel Now" }
            : {
                title: `Cancel ${whose.value} subscription on ${shortDate(sub.value?.currentPeriodEnd)}?`,
                body: "It keeps working until then, and can be resumed before that date.",
                confirmLabel: "Cancel at Period End",
              },
        doneMessage: () => (cancelWhen.value === "now" ? "Canceled." : "Set to cancel at the end of the period."),
      };
    case "resume":
      return {
        title: "Resume the subscription",
        endpoint: `/api/ops/communities/${id.value}/resume`,
        submitLabel: "Resume",
        confirmation: () => ({ title: `Resume ${whose.value} subscription?`, body: `It renews on ${shortDate(sub.value?.currentPeriodEnd)} as usual.` }),
        doneMessage: () => "Resumed. It renews as usual.",
      };
    case "trial":
      return {
        title: "Extend the trial",
        description: c.value?.trialEndsAt ? `The trial ends ${shortDate(c.value.trialEndsAt)} now.` : "It has no trial running now.",
        endpoint: `/api/ops/communities/${id.value}/trial`,
        submitLabel: "Extend trial",
        body: () => ({ trialEndsOn: trialEndsOn.value }),
        problem: () => (trialEndsOn.value ? null : "Pick the date the trial should end."),
        confirmation: () => ({ title: `Extend ${name}'s trial to ${shortDate(`${trialEndsOn.value}T23:59:59Z`)}?`, body: "It keeps full access until the end of that day (UTC)." }),
        doneMessage: () => "Trial extended.",
      };
    case "comp":
      return isFree.value
        ? {
            title: "Remove free",
            endpoint: `/api/ops/communities/${id.value}/comp`,
            submitLabel: "Remove free",
            destructive: true,
            body: () => ({ free: false }),
            confirmation: () => ({
              title: `Remove free from ${name}?`,
              body: "Its subscription status decides access again. If that's canceled or expired, it loses access now.",
              confirmLabel: "Remove Free",
            }),
            doneMessage: () => "No longer free.",
          }
        : {
            title: "Mark free",
            description: "A free community keeps access whatever its billing says.",
            endpoint: `/api/ops/communities/${id.value}/comp`,
            submitLabel: "Mark free",
            body: () => ({ free: true }),
            confirmation: () => ({
              title: `Mark ${name} free?`,
              body: sub.value && sub.value.status !== "canceled" ? "Its Stripe subscription keeps charging until you cancel it." : "Stripe isn't changed.",
            }),
            doneMessage: (res: any) => (res?.result?.stillBilled ? "Marked free. Its Stripe subscription is still running." : "Marked free."),
          };
    case "reband":
      return {
        title: "Change band",
        description: `It pays for ${billing.value?.band?.name ?? currentBand.value ?? "an unknown band"} now. The new band applies from the next renewal (${shortDate(sub.value?.currentPeriodEnd)}), with no proration and no onboarding fee. Its HOA Admins are emailed.`,
        endpoint: `/api/ops/communities/${id.value}/reband`,
        submitLabel: "Change band",
        body: () => ({ bandSlug: bandSlug.value }),
        problem: () => (!bandSlug.value ? "Choose a band." : bandSlug.value === currentBand.value ? "That's the band it's on." : null),
        confirmation: () => ({
          title: `Move ${name} to ${bandChoices.value.find((b: any) => b.slug === bandSlug.value)?.name ?? bandSlug.value}?`,
          body: `From ${shortDate(sub.value?.currentPeriodEnd)}. Nothing is charged before then.`,
        }),
        doneMessage: () => "Band changed from the next renewal.",
      };
    case "contact":
      return {
        title: "Change the billing contact",
        description: c.value?.billingAccount
          ? `This is ${c.value.billingAccount.name}'s Stripe customer; it covers every community on that account.`
          : "Stripe sends invoices and receipts here.",
        endpoint: `/api/ops/communities/${id.value}/billing-contact`,
        submitLabel: "Save contact",
        body: () => ({ email: contactEmail.value.trim(), ...(contactName.value.trim() ? { name: contactName.value.trim() } : {}) }),
        problem: () => (/^\S+@\S+\.\S+$/.test(contactEmail.value.trim()) ? null : "Enter an email address."),
        confirmation: () => ({ title: `Send ${whose.value} invoices to ${contactEmail.value.trim()}?`, body: "From the next invoice on." }),
        doneMessage: () => "Billing contact changed.",
      };
    case "welcome":
      return {
        title: "Re-send the welcome email",
        description: `To ${welcomeTo.value?.name || "this HOA Admin"}${welcomeTo.value?.email ? ` (${welcomeTo.value.email})` : ""}.`,
        endpoint: `/api/ops/communities/${id.value}/resend-welcome`,
        submitLabel: "Send",
        body: () => ({ memberId: welcomeTo.value?.id }),
        confirmation: () => ({ title: `Email ${welcomeTo.value?.name || "them"} the welcome again?` }),
        doneMessage: (res: any) => `Sent to ${res?.result?.sentTo ?? "them"}.`,
      };
    case "receipt":
      return {
        title: "Email a receipt",
        description: receiptCharge.value ? `For the ${money(receiptCharge.value.amount, receiptCharge.value.currency)} charge on ${shortDate(receiptCharge.value.created)}. Stripe sends it (live mode only).` : undefined,
        endpoint: `/api/ops/charges/${receiptCharge.value?.id}/receipt`,
        submitLabel: "Send receipt",
        body: () => (receiptEmail.value.trim() ? { email: receiptEmail.value.trim() } : {}),
        confirmation: () => ({ title: `Email the receipt to ${receiptEmail.value.trim() || "the billing contact"}?` }),
        doneMessage: (res: any) => `Receipt sent to ${res?.result?.sentTo ?? "them"}.`,
      };
    case "viewas":
      return {
        title: "View as a role",
        description: "A preview of what that role can reach here, from the rules the app enforces. Nothing is changed; the preview is logged.",
        endpoint: `/api/ops/communities/${id.value}/view-as`,
        submitLabel: "Preview",
        body: () => ({
          role: viewRole.value,
          ...(viewRole.value === "board" ? { boardTitle: viewTitle.value } : {}),
          ...(viewRole.value === "property_manager" ? { grants: viewGrants.value } : {}),
        }),
        confirmation: () => ({ title: `Preview ${name} as a ${PREVIEW_ROLES.find((r) => r.value === viewRole.value)?.label.toLowerCase()}?`, confirmLabel: "Preview" }),
        doneMessage: () => "Preview ready.",
      };
    case "portal":
      return {
        title: "Open the billing portal",
        description: "You'll see what its HOA Admins see. Changes there are real, and Stripe makes them.",
        endpoint: `/api/ops/communities/${id.value}/portal`,
        submitLabel: "Open portal",
        confirmation: () => ({ title: `Open ${whose.value} billing portal?`, body: "It opens in this tab and comes back here." }),
        doneMessage: () => "Opening the portal…",
      };
    default:
      return null;
  }
});

// The dialog has closed (so `action` is already null) by the time this runs.
async function onDone(res: any) {
  if (res?.action === "view_as") {
    preview.value = res.result ?? null;
    return;
  }
  if (res?.action === "portal_open") {
    if (res.result?.url) await navigateTo(res.result.url, { external: true });
    else useConfirm().alert({ title: "That portal session was already opened", body: "Open the portal again for a new link." });
    return;
  }
  await refresh();
}
</script>

<template>
  <OpsShell :title="c?.name ?? 'Community'" :description="c ? `/${c.slug}` : undefined" back-to="/ops/communities" back-label="Communities">
    <div v-if="error" class="py-10">
      <AppEmptyState
        :title="error.statusCode === 404 ? 'No such community' : 'Couldn\'t load this community'"
        :description="failureReason(error, 'Reload the page to try again.')"
        icon="lucide:building-2"
      />
    </div>
    <div v-else-if="pending && !data" class="py-16 text-center type-meta t-text-muted">Loading…</div>

    <template v-else-if="c">
      <!-- Status line -->
      <div class="flex flex-wrap items-center gap-2">
        <OpsStatusPill :status="c.status" />
        <span v-if="c.trialEndingSoon" class="type-meta text-warning">Trial ends {{ relativeDays(c.trialEndsAt) }}</span>
        <span v-else-if="c.status === 'trial' && c.trialEndsAt" class="type-meta t-text-muted">Trial ends {{ shortDate(c.trialEndsAt) }}</span>
        <span v-if="c.inGrace" class="type-meta text-info">Transition grace until {{ shortDate(c.graceEndsAt) }}</span>
        <span v-if="c.billingAccount" class="type-meta t-text-muted">Billed through {{ c.billingAccount.name }}</span>
        <span class="type-meta t-text-muted">Signed up {{ shortDate(c.signupAt) }}</span>
        <AppButton v-if="canSupport" variant="ghost" size="sm" class="ml-auto" @click="start('viewas')">View as…</AppButton>
        <span v-if="canAct && !c.billingAccount" class="flex flex-wrap gap-2">
          <AppButton v-if="canTrial" variant="outline" size="sm" @click="start('trial')">Extend trial</AppButton>
          <AppButton variant="outline" size="sm" @click="start('comp')">{{ isFree ? "Remove free" : "Mark free" }}</AppButton>
        </span>
      </div>

      <!-- Links -->
      <div class="mt-3 flex flex-wrap gap-2">
        <AppButton v-if="links?.stripeCustomer" as="a" :href="links.stripeCustomer" target="_blank" rel="noopener" variant="outline" size="sm">Stripe customer</AppButton>
        <AppButton v-if="links?.stripeSubscription" as="a" :href="links.stripeSubscription" target="_blank" rel="noopener" variant="outline" size="sm">Stripe subscription</AppButton>
        <AppButton v-if="links?.directus" as="a" :href="links.directus" target="_blank" rel="noopener" variant="outline" size="sm">Directus item</AppButton>
        <AppButton v-if="links?.app" as="a" :href="links.app" variant="ghost" size="sm">Open community</AppButton>
      </div>

      <div class="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <!-- People -->
        <section class="ios-card p-4">
          <h2 class="type-card t-text">People</h2>
          <div class="mt-2 grid grid-cols-3 gap-2 text-center">
            <div><p class="type-section tabular-nums t-text">{{ people.counts.members }}</p><p class="type-micro t-text-muted">members</p></div>
            <div><p class="type-section tabular-nums t-text">{{ people.counts.owners }}</p><p class="type-micro t-text-muted">owners</p></div>
            <div><p class="type-section tabular-nums t-text">{{ people.counts.tenants }}</p><p class="type-micro t-text-muted">tenants</p></div>
          </div>
          <p class="mt-1 text-center type-micro t-text-muted">
            {{ people.counts.units }} units in the app · {{ people.counts.declaredUnits || "none" }} declared at signup
            <template v-if="people.counts.unknownResidency"> · {{ people.counts.unknownResidency }} without residency</template>
          </p>

          <p class="mt-4 type-label t-text-muted">HOA Admins</p>
          <ul class="mt-1 divide-y divide-[var(--theme-border-light)]">
            <li v-for="p in people.hoaAdmins" :key="p.id" class="flex items-center justify-between gap-3 py-2">
              <span class="min-w-0">
                <span class="block truncate type-body t-text">{{ p.name || "—" }}<span v-if="p.status === 'pending'" class="ml-1 type-micro text-warning">invited</span></span>
                <a v-if="p.email" :href="`mailto:${p.email}`" class="block truncate type-micro t-text-muted hover:underline">{{ p.email }}</a>
              </span>
              <span class="flex shrink-0 items-center gap-2">
                <span class="type-micro t-text-muted">signed in {{ relativeDays(p.lastSignInAt) }}</span>
                <AppButton v-if="canWrite" variant="ghost" size="sm" class="h-7 px-2" @click="startWelcome(p)">Re-send welcome</AppButton>
              </span>
            </li>
            <li v-if="!people.hoaAdmins.length" class="py-2 type-meta text-warning">This community has no HOA Admin.</li>
          </ul>

          <template v-if="people.boardOfficers.length">
            <p class="mt-4 type-label t-text-muted">Board officers</p>
            <ul class="mt-1 divide-y divide-[var(--theme-border-light)]">
              <li v-for="p in people.boardOfficers" :key="p.id" class="flex items-center justify-between gap-3 py-2">
                <span class="min-w-0">
                  <span class="block truncate type-body t-text">{{ p.name || "—" }}</span>
                  <a v-if="p.email" :href="`mailto:${p.email}`" class="block truncate type-micro t-text-muted hover:underline">{{ p.email }}</a>
                </span>
                <span class="shrink-0 type-micro t-text-muted">{{ BOARD_TITLE[p.title] ?? p.title }}</span>
              </li>
            </ul>
          </template>

          <template v-if="people.propertyManagers.length">
            <p class="mt-4 type-label t-text-muted">Property Managers</p>
            <ul class="mt-1 divide-y divide-[var(--theme-border-light)]">
              <li v-for="p in people.propertyManagers" :key="p.id" class="py-2">
                <span class="block truncate type-body t-text">{{ p.name || "—" }}</span>
                <a v-if="p.email" :href="`mailto:${p.email}`" class="block truncate type-micro t-text-muted hover:underline">{{ p.email }}</a>
                <span class="mt-1 flex flex-wrap gap-1">
                  <span v-for="g in p.grants" :key="g" class="rounded-full t-bg-subtle px-2 py-0.5 type-micro t-text-secondary">{{ grantLabel(g) }}</span>
                  <span v-if="!p.grants.length" class="type-micro t-text-muted">No grants</span>
                </span>
              </li>
            </ul>
          </template>

          <template v-if="people.helpers?.length || people.committees?.length">
            <p class="mt-4 type-label t-text-muted">Helpers and committees</p>
            <ul class="mt-1 divide-y divide-[var(--theme-border-light)]">
              <li v-for="h in [...(people.helpers ?? []), ...(people.committees ?? [])]" :key="h.id" class="py-2">
                <span class="block truncate type-body t-text">{{ h.name || "—" }}<span v-if="(people.committees ?? []).includes(h)" class="type-micro t-text-muted"> · committee</span></span>
                <span class="mt-1 flex flex-wrap gap-1">
                  <span v-for="g in h.areas" :key="g" class="rounded-full t-bg-subtle px-2 py-0.5 type-micro t-text-secondary">{{ grantLabel(g) }}</span>
                </span>
              </li>
            </ul>
          </template>

          <template v-if="people.billingAccountMembers.length">
            <p class="mt-4 type-label t-text-muted">{{ c.billingAccount?.name }} (billing account)</p>
            <ul class="mt-1 divide-y divide-[var(--theme-border-light)]">
              <li v-for="p in people.billingAccountMembers" :key="p.id" class="flex items-center justify-between gap-3 py-2">
                <span class="min-w-0">
                  <span class="block truncate type-body t-text">{{ p.name || "—" }}</span>
                  <a v-if="p.email" :href="`mailto:${p.email}`" class="block truncate type-micro t-text-muted hover:underline">{{ p.email }}</a>
                </span>
                <span class="shrink-0 type-micro t-text-muted">{{ BILLING_ROLE[p.role] ?? p.role }}</span>
              </li>
            </ul>
          </template>
        </section>

        <!-- Billing -->
        <section class="ios-card p-4">
          <h2 class="type-card t-text">Billing</h2>
          <p v-if="billing.error" class="mt-2 rounded-lg bg-warning/15 px-3 py-2 type-meta text-warning">{{ billing.error }}</p>

          <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 type-meta">
            <dt class="t-text-muted">Band</dt>
            <dd class="t-text">{{ billing.band?.name ?? "—" }}</dd>
            <dt class="t-text-muted">Units now fit</dt>
            <dd :class="bandMismatch ? 'text-warning' : 't-text'">
              {{ billing.bandForUnits ? `${billing.bandForUnits.name} (${billing.bandForUnits.units} units)` : "—" }}
            </dd>
            <template v-if="billing.subscription">
              <dt class="t-text-muted">Subscription</dt>
              <dd class="flex flex-wrap items-center gap-1">
                <OpsStatusPill :status="billing.subscription.status" />
                <span v-if="billing.subscription.cancelAtPeriodEnd" class="type-micro text-warning">cancels at period end</span>
              </dd>
              <dt class="t-text-muted">Per month</dt>
              <dd class="tabular-nums t-text">{{ money(billing.subscription.monthlyValueCents) }}</dd>
              <template v-if="billing.source === 'billing_account'">
                <dt class="t-text-muted">Quantity</dt>
                <dd class="t-text">{{ billing.subscription.quantity }} communities</dd>
              </template>
              <template v-if="billing.subscription.status !== 'canceled'">
                <dt class="t-text-muted">{{ billing.subscription.cancelAtPeriodEnd ? "Ends" : "Renews" }}</dt>
                <dd class="t-text">{{ shortDate(billing.subscription.currentPeriodEnd) }}</dd>
              </template>
              <template v-if="billing.subscription.discount">
                <dt class="t-text-muted">Discount</dt>
                <dd class="t-text">
                  {{ billing.subscription.discount.promotionCode || billing.subscription.discount.name || "Coupon" }} ·
                  {{ billing.subscription.discount.percentOff ? `${billing.subscription.discount.percentOff}%` : money(billing.subscription.discount.amountOff) }}
                  {{ billing.subscription.discount.duration }}
                </dd>
              </template>
            </template>
          </dl>
          <p v-if="!billing.subscription && !billing.error" class="mt-2 type-meta t-text-muted">No Stripe subscription on record.</p>
          <p v-if="billing.customer?.email" class="mt-2 type-micro t-text-muted">Invoices go to {{ billing.customer.email }}</p>
          <p v-if="bandMismatch" class="mt-2 type-micro text-warning">
            Its units now fall into a different band than the one it pays for.
          </p>
          <div v-if="canAct && (sub || links?.stripeCustomer)" class="mt-3 flex flex-wrap gap-2">
            <AppButton v-if="sub && sub.status !== 'canceled'" variant="outline" size="sm" @click="start('cancel')">Cancel…</AppButton>
            <AppButton v-if="sub?.cancelAtPeriodEnd && sub.status !== 'canceled'" variant="outline" size="sm" @click="start('resume')">Resume</AppButton>
            <AppButton v-if="sub && sub.status !== 'canceled' && !c.billingAccount && bandChoices.length" variant="outline" size="sm" @click="start('reband')">Change band…</AppButton>
            <AppButton v-if="links?.stripeCustomer" variant="ghost" size="sm" @click="start('portal')">Billing portal</AppButton>
            <AppButton v-if="links?.stripeCustomer" variant="ghost" size="sm" @click="start('contact')">Billing contact…</AppButton>
          </div>
          <p v-else-if="canWrite && billing.otherMode" class="mt-2 type-micro t-text-muted">Actions are off for objects in the other Stripe mode.</p>

          <p class="mt-4 type-label t-text-muted">Invoices</p>
          <ul v-if="billing.invoices.length" class="mt-1 divide-y divide-[var(--theme-border-light)]">
            <li v-for="inv in billing.invoices" :key="inv.id" class="flex items-center justify-between gap-2 py-1.5 type-meta">
              <a v-if="inv.url" :href="inv.url" target="_blank" rel="noopener" class="t-text hover:underline">{{ shortDate(inv.created) }}</a>
              <span v-else class="t-text">{{ shortDate(inv.created) }}</span>
              <span class="tabular-nums t-text-secondary">{{ money(inv.total, inv.currency) }}</span>
              <OpsStatusPill :status="inv.status" />
            </li>
          </ul>
          <p v-else class="mt-1 type-micro t-text-muted">None.</p>

          <p class="mt-4 type-label t-text-muted">Charges and refunds</p>
          <ul v-if="billing.charges.length" class="mt-1 divide-y divide-[var(--theme-border-light)]">
            <li v-for="ch in billing.charges" :key="ch.id" class="py-1.5 type-meta">
              <span class="flex items-center justify-between gap-2">
                <span class="t-text">{{ shortDate(ch.created) }}<span v-if="ch.last4" class="ml-1 type-micro t-text-muted">•••• {{ ch.last4 }}</span></span>
                <span class="tabular-nums t-text-secondary">{{ money(ch.amount, ch.currency) }}</span>
                <OpsStatusPill :status="ch.refunded ? 'refunded' : ch.amountRefunded ? 'partially_refunded' : ch.status" />
                <AppButton v-if="canAct && ch.refundable" variant="ghost" size="sm" class="h-7 px-2" @click="startRefund(ch)">Refund</AppButton>
                <AppButton v-if="canAct && ch.status === 'succeeded'" variant="ghost" size="sm" class="h-7 px-2" @click="startReceipt(ch)">Receipt</AppButton>
              </span>
              <span v-if="ch.amountRefunded" class="block type-micro text-warning">{{ money(ch.amountRefunded, ch.currency) }} refunded</span>
              <span v-if="ch.failureMessage" class="block type-micro text-destructive">{{ ch.failureMessage }}</span>
            </li>
          </ul>
          <p v-else class="mt-1 type-micro t-text-muted">None.</p>
        </section>
      </div>

      <!-- Activity -->
      <section class="ios-card mt-4 p-4">
        <h2 class="type-card t-text">Activity</h2>
        <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 type-meta sm:grid-cols-4">
          <dt class="t-text-muted">Last HOA Admin sign-in</dt>
          <dd class="t-text">{{ relativeDays(activity.lastAdminSignInAt) }}</dd>
          <dt class="t-text-muted">AI wallet</dt>
          <dd class="t-text">
            <template v-if="activity.aiWallet">{{ activity.aiWallet.balance_credits ?? 0 }} credits</template>
            <template v-else>—</template>
          </dd>
        </dl>
        <p class="mt-4 type-label t-text-muted">Community audit log (last 20)</p>
        <ul v-if="activity.audit.length" class="mt-1 divide-y divide-[var(--theme-border-light)]">
          <li v-for="a in activity.audit" :key="a.id" class="py-1.5">
            <span class="block type-meta t-text">{{ a.summary || a.eventType }}</span>
            <span class="block type-micro t-text-muted">{{ shortDate(a.occurredAt) }}<template v-if="a.actorName"> · {{ a.actorName }}</template></span>
          </li>
        </ul>
        <p v-else class="mt-1 type-micro t-text-muted">Nothing logged.</p>
      </section>

      <section v-if="preview" class="ios-card mt-4 p-4" data-ops-preview>
        <div class="flex items-start justify-between gap-2">
          <div>
            <h2 class="type-card t-text">Viewing as {{ PREVIEW_ROLES.find((r) => r.value === preview.preview.role)?.label.toLowerCase() }}</h2>
            <p class="type-micro t-text-muted">
              What this role can reach in {{ preview.community.name }}, from the app's rules.
              <template v-if="preview.holders != null"> {{ preview.holders }} {{ preview.holders === 1 ? "person holds" : "people hold" }} it here.</template>
            </p>
          </div>
          <AppButton variant="ghost" size="sm" @click="preview = null">Close</AppButton>
        </div>
        <div class="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <ul class="space-y-1">
            <li v-for="cap in preview.preview.capabilities" :key="cap.key" class="flex items-center gap-2 type-meta">
              <Icon :name="cap.allowed ? 'lucide:check' : 'lucide:x'" :class="['size-4 shrink-0', cap.allowed ? 'text-success' : 't-text-muted']" />
              <span :class="cap.allowed ? 't-text' : 't-text-muted'">{{ cap.label }}</span>
              <span v-if="cap.note" class="type-micro t-text-muted">({{ cap.note }})</span>
            </li>
          </ul>
          <dl class="grid grid-cols-2 gap-x-3 gap-y-1.5 type-meta">
            <dt class="t-text-muted">Polls</dt>
            <dd class="t-text">{{ preview.preview.polls.manage ? "Run them" : preview.preview.polls.vote ? "Read and vote" : preview.preview.polls.read ? "Read" : "None" }}</dd>
            <dt class="t-text-muted">Community ledger</dt>
            <dd class="t-text">{{ preview.preview.ledger.read ? preview.preview.ledger.tiers.join(", ") : "None" }}</dd>
            <dt class="t-text-muted">Requests</dt>
            <dd class="t-text">{{ preview.preview.requests.communityInbox ? "The community inbox" : "Their own only" }}</dd>
            <dt class="t-text-muted">Ask my community</dt>
            <dd class="t-text">{{ preview.preview.support.askCommunity ? "Yes" : "No" }}</dd>
            <dt class="t-text-muted">Contact HOA Connect</dt>
            <dd class="t-text">{{ preview.preview.support.contactHoaConnect.length ? preview.preview.support.contactHoaConnect.join(", ") : "No" }}</dd>
          </dl>
        </div>
      </section>

      <!-- Features: every switch, its state, and the operator lock -->
      <OpsAiSettingsChanges v-if="canOps('ai.content')" class="mt-4" :org-id="id" />

      <section class="ios-card mt-6 p-4" data-ops-features>
        <h2 class="type-card t-text">Features</h2>
        <ul class="mt-3 divide-y t-border">
          <li v-for="row in featureRows" :key="row.key" class="flex items-center gap-3 py-2" :class="row.parent ? 'pl-6' : ''">
            <span class="min-w-0 flex-1">
              <span class="type-body t-text">{{ row.label }}</span>
              <span class="type-meta t-text-muted"> · {{ row.group }}</span>
              <span v-if="row.state.state === 'locked'" class="type-meta block text-warning">
                Locked{{ row.state.via ? ` (through ${row.state.via})` : "" }}: {{ row.state.reason }}
              </span>
              <span v-else-if="row.state.state === 'off'" class="type-meta block t-text-muted">Off{{ row.state.via ? ` (through ${row.state.via})` : " (their choice)" }}</span>
            </span>
            <template v-if="canLock">
              <AppButton v-if="data?.features?.locks?.[row.key]" variant="outline" size="sm" @click="startFeature(row, false)">Unlock</AppButton>
              <AppButton v-else variant="outline" size="sm" @click="startFeature(row, true)">Lock</AppButton>
            </template>
          </li>
        </ul>
      </section>

      <OpsActionDialog v-if="actionProps" v-model:open="actionOpen" v-bind="actionProps" @done="onDone">
        <div v-if="action === 'cancel'" class="space-y-2">
          <AppSegmentedControl
            v-model="cancelWhen"
            :items="[{ value: 'period_end', label: 'At period end' }, { value: 'now', label: 'Now' }]"
            size="sm"
            label="When"
          />
          <p class="type-micro t-text-muted">
            {{ cancelWhen === "now" ? "Ends today. Nothing is refunded." : `Keeps working until ${shortDate(sub?.currentPeriodEnd)}.` }}
          </p>
        </div>
        <div v-else-if="action === 'reband'" class="space-y-1.5">
          <Label for="ops-band">Band</Label>
          <select id="ops-band" v-model="bandSlug" class="w-full rounded-lg border border-[var(--theme-border-primary)] bg-transparent px-3 py-2 type-body t-text">
            <option value="" disabled>Choose a band</option>
            <option v-for="b in bandChoices" :key="b.slug" :value="b.slug" :disabled="b.slug === currentBand">
              {{ b.name }}<template v-if="b.priceMonthly != null"> · {{ money(Math.round(b.priceMonthly * 100)) }}/month</template><template v-if="b.slug === currentBand"> (now)</template>
            </option>
          </select>
          <p v-if="billing.bandForUnits" class="type-micro t-text-muted">Its units ({{ billing.bandForUnits.units }}) fit {{ billing.bandForUnits.name }}.</p>
        </div>
        <div v-else-if="action === 'contact'" class="space-y-3">
          <div class="space-y-1.5">
            <Label for="ops-contact-email">Email</Label>
            <AppInput id="ops-contact-email" v-model="contactEmail" type="email" autocomplete="off" />
          </div>
          <div class="space-y-1.5">
            <Label for="ops-contact-name">Name (optional)</Label>
            <AppInput id="ops-contact-name" v-model="contactName" autocomplete="off" />
          </div>
        </div>
        <div v-else-if="action === 'receipt'" class="space-y-1.5">
          <Label for="ops-receipt-email">Send to</Label>
          <AppInput id="ops-receipt-email" v-model="receiptEmail" type="email" autocomplete="off" placeholder="The billing contact" />
        </div>
        <div v-else-if="action === 'viewas'" class="space-y-3">
          <div class="space-y-1.5">
            <Label for="ops-view-role">Role</Label>
            <select id="ops-view-role" v-model="viewRole" class="w-full rounded-lg border border-[var(--theme-border-primary)] bg-transparent px-3 py-2 type-body t-text">
              <option v-for="r in PREVIEW_ROLES" :key="r.value" :value="r.value">{{ r.label }}</option>
            </select>
          </div>
          <div v-if="viewRole === 'board'" class="space-y-1.5">
            <Label for="ops-view-title">Office</Label>
            <select id="ops-view-title" v-model="viewTitle" class="w-full rounded-lg border border-[var(--theme-border-primary)] bg-transparent px-3 py-2 type-body t-text">
              <option v-for="(label, key) in BOARD_TITLE" :key="key" :value="key">{{ label }}</option>
            </select>
          </div>
          <fieldset v-if="viewRole === 'property_manager'" class="space-y-1">
            <legend class="type-label t-text-muted">Grants</legend>
            <label v-for="g in MANAGER_GRANT_KEYS" :key="g" class="flex items-center gap-2 type-meta t-text-secondary">
              <input v-model="viewGrants" type="checkbox" :value="g" />
              {{ grantLabel(g) }}
            </label>
          </fieldset>
        </div>
        <div v-else-if="action === 'trial'" class="space-y-1.5">
          <Label for="ops-trial-ends">Trial ends on</Label>
          <DateInput id="ops-trial-ends" v-model="trialEndsOn" :min="today()" :max="trialMax" />
          <p class="type-micro t-text-muted">At most {{ TRIAL_MAX_DAYS }} days from today.</p>
        </div>
      </OpsActionDialog>
      <OpsRefundDialog v-model:open="refundOpen" :charge="refundCharge" :payer="whose.replace(/'s$/, '')" @done="refresh()" />
    </template>
  </OpsShell>
</template>
