<script setup lang="ts">
// Settings → Public site. Slimmed to infrastructure only: choose the built-in
// landing vs an external marketing site, and connect a custom/APEX domain. The
// actual landing DESIGN (sections, hero, theme, AI) now lives in the drag-and-
// drop builder at /admin/settings/site ("Design your site") — this page links to
// it. (The old monolithic editor was replaced by that builder.)
import { toast } from "vue-sonner";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { failureReason } from "#core/shared/failure-reason";

const route = useRoute();
const { navigateToOrg, buildOrgPath } = useOrgNavigation();
const config = useRuntimeConfig();
const mainDomain = computed(() => (config.public.mainDomain as string) || "app.hoaconnect.info");
const slug = computed(() => route.params.slug as string);

const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);
const orgItems = useDirectusItems("hoa_organizations");

const org = ref<any>(null);
const loading = ref(true);

const externalMode = ref(false);
const externalUrlInput = ref("");

/**
 * `keep`: an unsaved landing choice stays as the person left it while the domain
 * below it is reread. Only a first read shows the spinner.
 */
const load = async (keep = false) => {
  if (!orgId.value) return;
  const was = org.value?.id === orgId.value ? org.value : null;
  if (!was) loading.value = true;
  try {
    const o: any = await orgItems.get(orgId.value, {
      fields: [
        "id",
        "external_url",
        "custom_domain",
        "domain_verified",
        "domain_config",
        "domain_type",
      ],
    });
    org.value = o;
    const url = was?.external_url || "";
    if (keep && was && (externalUrlInput.value !== url || externalMode.value !== !!url)) return;
    externalUrlInput.value = o.external_url || "";
    externalMode.value = !!o.external_url;
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load public site settings"));
  } finally {
    loading.value = false;
  }
};
watch(orgId, () => load(), { immediate: true });

// ── External-site vs built-in landing ──────────────────────────────────────
const landing = useSaving();
const appBase = computed(() =>
  ((config.public.appUrl as string) || `https://${mainDomain.value}`).replace(/\/$/, "")
);
const portalUrl = computed(() => `${appBase.value}/${slug.value}`);

const saveExternalUrl = async () => {
  const id = orgId.value;
  if (!id) return;
  const url = externalMode.value ? externalUrlInput.value.trim() : "";
  if (externalMode.value && url && !/^https?:\/\//i.test(url)) {
    toast.error("Enter a full URL, e.g. https://yourbuilding.com");
    return;
  }
  await landing.run(async () => {
    try {
      await orgItems.update(id, { external_url: url || null } as any);
      toast.success(url ? "External site saved — built-in landing disabled" : "Built-in landing enabled");
      await load();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save"));
    }
  });
};

// ── Custom domain ───────────────────────────────────────────────────────────
const domainInput = ref("");
const domain = useSaving();
// Its own, with the dialog as its root: the dialog's leaving must not take the form's root with it.
const removal = useSaving();
// The template reads them through a function: with a v-model inside nested v-ifs, vue-tsc
// takes a bare saver for a ref and asks for `.value`.
const savers = () => ({ landing, domain, removal });

const hasDomain = computed(() => !!org.value?.custom_domain);
const isVerified = computed(() => !!org.value?.domain_verified);
const cfg = computed<any>(() => org.value?.domain_config || {});
const domainType = computed(() => org.value?.domain_type || "apex");
const isApex = computed(() => domainType.value === "apex");

const statusLabel = computed(() => {
  if (!hasDomain.value) return "Not connected";
  return isVerified.value ? "Live" : "Pending verification";
});
const statusTone = computed(() => (!hasDomain.value ? "neutral" : isVerified.value ? "good" : "warn"));

const connect = async () => {
  if (!orgId.value || !domainInput.value.trim()) return;
  await domain.run("connect", async () => {
    try {
      await $fetch("/api/domains/connect", {
        method: "POST",
        body: { organizationId: orgId.value, domain: domainInput.value.trim() },
      });
      toast.success("Domain connected — add the DNS records, then verify");
      domainInput.value = "";
      await load(true);
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to connect domain"));
    }
  });
};

const verify = async () => {
  if (!orgId.value) return;
  await domain.run("verify", async () => {
    try {
      const res: any = await $fetch("/api/domains/verify", {
        method: "POST",
        body: { organizationId: orgId.value },
      });
      if (res.verified) toast.success("Domain verified — your site is going live");
      else toast.warning(res.message || "Verification record not found yet");
      await load(true);
    } catch (e: any) {
      toast.error(failureReason(e, "Verification failed"));
    }
  });
};

const showDisconnectConfirm = ref(false);
const disconnect = async () => {
  if (!orgId.value) return;
  await removal.run(async () => {
    try {
      await $fetch("/api/domains/disconnect", {
        method: "POST",
        body: { organizationId: orgId.value },
      });
      toast.success("Domain disconnected");
      showDisconnectConfirm.value = false;
      await load(true);
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to disconnect"));
    }
  });
};

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  } catch {
    /* ignore */
  }
};

// On a phone (plan 2.8) the setup reads as status; DNS records and the landing switch stay at the desk.
const phone = usePhoneLayout();

useSeoMeta({ title: "Public site" });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/settings/organization')"
        back-label="Settings"
        title="Public site"
        description="Choose your landing page setup and connect a custom domain."
      >
        <template #actions>
          <!-- `as="a"` rather than an <a> wrapping a <AppButton>: a link may not
               contain interactive content, and the wrapper gave the row two
               focusable stops for one action. -->
          <AppButton
            as="a"
            :href="`/${slug}`"
            target="_blank"
            rel="noopener"
            variant="outline"
            size="sm"
          >
            <Icon name="lucide:external-link" class="w-4 h-4 mr-1.5" />
            View site
          </AppButton>
        </template>
      </AppPageHeader>

      <div v-if="loading" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <AppDeskOnly v-else-if="phone" label="Set up the domain on a computer" hint="Open it on a computer to add DNS records or change the landing page.">
        <AppGroupedList as="dl" data-testid="domains-phone-status">
          <AppGroupedField label="Landing page" :value="org?.external_url ? 'External site' : 'Built-in'" />
          <AppGroupedField v-if="org?.external_url" label="External site" :value="org.external_url" mono />
          <AppGroupedField label="Custom domain" :value="org?.custom_domain || 'None'" :mono="hasDomain" />
          <AppGroupedField label="Status"><AppStatusDot :tone="statusTone" :label="statusLabel" /></AppGroupedField>
        </AppGroupedList>
      </AppDeskOnly>

      <template v-else>
        <!-- Design-your-site CTA -->
        <div class="ios-card p-6 flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-start gap-3">
            <span class="t-icon-chip"><Icon name="lucide:layout-template" class="w-5 h-5" /></span>
            <div>
              <h2 class="type-card">Design your site</h2>
              <p class="text-sm t-text-muted mt-0.5">
                Build your landing page — add and reorder sections, edit content, and preview live.
              </p>
            </div>
          </div>
          <AppButton @click="navigateToOrg('/admin/settings/site')">
            <Icon name="lucide:paintbrush" class="w-4 h-4 mr-1.5" />
            Open builder
          </AppButton>
        </div>

        <!-- Public landing: built-in vs external marketing site -->
        <div :ref="savers().landing.root" class="ios-card p-6 space-y-4">
          <div>
            <h2 class="type-card">Landing page</h2>
            <p class="text-sm t-text-muted mt-0.5">
              Use HOA Connect's built-in landing, or host your own marketing site and use HOA Connect
              as the resident portal only.
            </p>
          </div>

          <div class="inline-flex rounded-lg border t-border p-0.5">
            <!-- allow-raw-button: a segment of the built-in/external control -->
            <!-- allow-shape: a segment of the built-in/external control -->
            <button
              type="button"
              @click="externalMode = false"
              :class="['px-3 py-1.5 rounded-md text-sm font-medium transition-colors', !externalMode ? 'bg-primary text-primary-foreground' : 't-text-muted hover:t-text']"
            >
              Built-in
            </button>
            <!-- allow-raw-button: a segment of the built-in/external control -->
            <!-- allow-shape: a segment of the built-in/external control -->
            <button
              type="button"
              @click="externalMode = true"
              :class="['px-3 py-1.5 rounded-md text-sm font-medium transition-colors', externalMode ? 'bg-primary text-primary-foreground' : 't-text-muted hover:t-text']"
            >
              External site
            </button>
          </div>

          <div v-if="externalMode" class="space-y-3">
            <div class="space-y-1.5">
              <Label for="ext-url">External site URL</Label>
              <AppInput id="ext-url" v-model="externalUrlInput" placeholder="https://yourbuilding.com" class="font-mono" />
              <p class="text-xs t-text-muted">
                When set, the built-in landing is disabled — visitors at your HOA Connect address are
                sent to the resident login.
              </p>
            </div>

            <div class="rounded-xl t-bg-subtle p-3 text-sm">
              <p class="t-text-muted mb-1.5">Add this "Resident Login" link to your external site:</p>
              <div class="flex items-center gap-2">
                <span class="font-mono break-all t-text">{{ portalUrl }}</span>
                <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0 shrink-0" @click="copy(portalUrl)">
                  <Icon name="lucide:copy" class="w-4 h-4" />
                </AppButton>
              </div>
            </div>
          </div>
          <p v-else class="text-xs t-text-muted">
            The built-in editorial landing is shown at your HOA Connect address.
            <!-- allow-raw-button: a text link inside a sentence -->
            <button type="button" class="t-link" @click="navigateToOrg('/admin/settings/site')">Design it →</button>
          </p>

          <AppButton :saving="savers().landing.is()" @click="saveExternalUrl">
            <Icon name="lucide:check" class="w-4 h-4 mr-2" />
            Save landing setting
          </AppButton>
        </div>

        <!-- Custom domain -->
        <div class="pt-2 flex items-center gap-3">
          <h2 class="type-section">Custom domain</h2>
          <AppStatusDot :tone="statusTone" :label="statusLabel" />
        </div>

        <!-- Connect form -->
        <div v-if="!hasDomain" :ref="savers().domain.root" class="ios-card p-6 space-y-4">
          <div class="space-y-1.5">
            <Label for="domain">Your domain</Label>
            <AppInput id="domain" v-model="domainInput" placeholder="yourbuilding.com" class="font-mono" />
            <p class="text-xs t-text-muted">
              Use your root domain (<span class="font-mono">yourbuilding.com</span>) or a subdomain
              (<span class="font-mono">portal.yourbuilding.com</span>). You'll add a couple of DNS records next.
            </p>
          </div>
          <AppButton :saving="savers().domain.is('connect')" saving-label="Connecting…" :disabled="!domainInput.trim()" @click="connect">
            <Icon name="lucide:globe" class="w-4 h-4 mr-2" />
            Connect domain
          </AppButton>
        </div>

        <!-- Connected: instructions + status -->
        <template v-else>
          <div class="ios-card p-6 space-y-2">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 min-w-0">
                <Icon name="lucide:globe" class="w-5 h-5 t-text-muted shrink-0" />
                <span class="font-mono font-medium truncate">{{ org?.custom_domain }}</span>
                <AppStatusDot :tone="statusTone" :label="statusLabel" />
              </div>
              <AppButton variant="ghost" size="sm" :disabled="savers().domain.active.value" @click="showDisconnectConfirm = true">
                <Icon name="lucide:unlink" class="w-4 h-4 mr-1.5" />
                Disconnect
              </AppButton>
            </div>
            <p v-if="isVerified" class="text-sm text-success flex items-center gap-1.5">
              <Icon name="lucide:check-circle" class="w-4 h-4" />
              Verified — your public site is served at this domain.
            </p>
          </div>

          <div class="ios-card p-6 space-y-5">
            <div>
              <h2 class="type-card">1. Point your domain to us</h2>
              <p class="text-sm t-text-muted mt-0.5">Add this at your DNS provider (GoDaddy, Cloudflare, Namecheap, Route 53…).</p>
            </div>

            <div v-if="isApex" class="space-y-3">
              <div class="rounded-xl t-bg-subtle p-3 text-sm space-y-2">
                <p class="font-medium t-text">Root domain — pick whichever your provider supports:</p>
                <ul class="space-y-1.5 t-text-muted">
                  <li><strong class="t-text">ALIAS / ANAME</strong> record: <span class="font-mono">@ → {{ mainDomain }}</span> (Cloudflare, Route 53, DNSimple…)</li>
                  <li><strong class="t-text">A</strong> record: <span class="font-mono">@ → your platform's IP</span> (ask your operator for the address)</li>
                  <li><strong class="t-text">Or</strong> CNAME <span class="font-mono">www → {{ mainDomain }}</span> and 301-redirect the root to <span class="font-mono">www</span></li>
                </ul>
              </div>
            </div>
            <div v-else class="rounded-xl t-bg-subtle p-3 text-sm">
              <p class="font-medium t-text mb-1">Subdomain</p>
              <p class="t-text-muted">Add a <strong class="t-text">CNAME</strong> record: <span class="font-mono">{{ (org?.custom_domain||'').split('.')[0] }} → {{ mainDomain }}</span></p>
            </div>

            <template v-if="cfg.record_name">
              <div>
                <h2 class="type-card">2. Add the verification record</h2>
                <p class="text-sm t-text-muted mt-0.5">Proves you own the domain. We check this when you verify.</p>
              </div>
              <div class="rounded-xl border t-border divide-y t-border text-sm">
                <div class="grid grid-cols-[5rem_1fr_auto] items-center gap-2 p-3">
                  <span class="t-text-muted">Type</span><span class="font-mono">TXT</span><span />
                </div>
                <div class="grid grid-cols-[5rem_1fr_auto] items-center gap-2 p-3">
                  <span class="t-text-muted">Name</span>
                  <span class="font-mono break-all">{{ cfg.record_name }}</span>
                  <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" @click="copy(cfg.record_name)"><Icon name="lucide:copy" class="w-4 h-4" /></AppButton>
                </div>
                <div class="grid grid-cols-[5rem_1fr_auto] items-center gap-2 p-3">
                  <span class="t-text-muted">Value</span>
                  <span class="font-mono break-all">{{ cfg.record_value }}</span>
                  <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" @click="copy(cfg.record_value)"><Icon name="lucide:copy" class="w-4 h-4" /></AppButton>
                </div>
              </div>

              <div class="flex items-center gap-3 pt-1">
                <AppButton :saving="savers().domain.is('verify')" saving-label="Checking…" @click="verify">
                  <Icon name="lucide:badge-check" class="w-4 h-4 mr-2" />
                  {{ isVerified ? "Re-check" : "Verify domain" }}
                </AppButton>
                <p class="text-xs t-text-muted">DNS changes can take a few minutes to propagate. SSL is issued automatically once verified.</p>
              </div>
            </template>
          </div>
        </template>
      </template>
    </PageContainer>

    <!-- Disconnect confirmation -->
    <Dialog v-model:open="showDisconnectConfirm">
      <AppDialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Disconnect this domain?</DialogTitle>
          <DialogDescription>
            <template v-if="isVerified">
              Your public site will stop being served at
              <span class="font-mono">{{ org?.custom_domain }}</span>. You can reconnect it later,
              but you'll need to re-verify.
            </template>
            <template v-else>
              This removes <span class="font-mono">{{ org?.custom_domain }}</span> and its pending
              verification.
            </template>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter :ref="savers().removal.root" class="gap-2">
          <AppButton variant="outline" @click="showDisconnectConfirm = false">Cancel</AppButton>
          <AppButton variant="destructive" :saving="savers().removal.is()" saving-label="Disconnecting…" @click="disconnect">Disconnect</AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>
  </div>
</template>
