<!--
  Branding › Email sender in the settings shape (docs/plan-ux-rollout.md W12.1):
  two grouped rows, each opening its sheet. The sender name saves from its
  sheet; the sending domain's sheet keeps its own verbs (Authenticate, Verify
  DNS, Save the from address, Remove domain), each on the route it always used.
-->
<template>
  <section class="space-y-2 max-w-2xl" aria-labelledby="email-sender-heading" data-testid="email-sender">
    <h2 id="email-sender-heading" class="type-meta px-4">Email sender</h2>
    <AppGroupedList as="ul">
      <li>
        <AppGroupedRow
          button
          icon="lucide:at-sign"
          title="Sender name"
          :meta="`${fromName || orgName || 'Your HOA'} <${effectiveFrom}>`"
          data-testid="sender-row-name"
          @click="openSheet('name')"
        />
      </li>
      <li>
        <AppGroupedRow
          button
          icon="lucide:globe"
          title="Sending domain"
          :meta="domainSummary"
          :status="domain ? (verified ? 'ok' : 'warn') : undefined"
          :status-label="domain ? (verified ? 'Verified' : 'Pending DNS') : undefined"
          data-testid="sender-row-domain"
          @click="openSheet('domain')"
        />
      </li>
    </AppGroupedList>
    <p class="type-meta px-4">Replies still go to your organization's email.</p>

    <AppBottomSheet
      :open="sheet !== null"
      :title="sheet === 'name' ? 'Sender name' : 'Sending domain'"
      :size="sheet === 'domain' ? 'lg' : 'sm'"
      :confirm-discard="sheet === 'name'"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form v-if="sheet === 'name'" id="sender-name-form" class="space-y-1.5" @submit.prevent="saveName">
        <Label for="from_name">Display name</Label>
        <AppInput
          id="from_name"
          v-model="fromName"
          :placeholder="orgName || 'Your HOA'"
          :disabled="savingName"
        />
        <p class="type-meta">
          The display name recipients see on your emails. Defaults to your organization name. Shown as
          <span class="font-medium">{{ fromName || orgName || "Your HOA" }} &lt;{{ effectiveFrom }}&gt;</span>.
        </p>
      </form>

      <div v-else-if="sheet === 'domain'" class="space-y-4">
        <p class="type-meta">
          Send from your own domain (e.g. <code>board@yourbuilding.com</code>) for full branding and
          best deliverability. Requires adding a few DNS records.
        </p>
        <!-- No domain yet -->
        <div v-if="!domain" class="space-y-2 max-w-md">
          <Label for="email_domain">Domain</Label>
          <div class="flex gap-2">
            <AppInput
              id="email_domain"
              v-model="domainInput"
              placeholder="yourbuilding.com"
              :disabled="authenticating"
            />
            <AppButton type="button" @click="authenticate" :disabled="authenticating">
              <Icon v-if="authenticating" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
              Authenticate
            </AppButton>
          </div>
          <p class="text-xs text-muted-foreground">
            We'll generate DNS records for you to add at your domain registrar.
          </p>
        </div>

        <!-- Domain set -->
        <div v-else class="space-y-4">
          <div class="flex items-center gap-2">
            <span class="font-medium">{{ domain }}</span>
            <span
              :class="[
                'text-xs px-2 py-0.5 rounded-md font-semibold',
                verified
                  ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
              ]"
            >
              {{ verified ? "Verified" : "Pending DNS" }}
            </span>
          </div>

          <!-- DNS records -->
          <div v-if="dns.length" class="space-y-2">
            <Label>Add these DNS records</Label>
            <div class="border rounded-lg overflow-x-auto">
              <table class="w-full text-xs">
                <thead class="t-bg-subtle">
                  <tr class="text-left">
                    <th class="p-2 font-medium">Type</th>
                    <th class="p-2 font-medium">Host / Name</th>
                    <th class="p-2 font-medium">Value</th>
                    <th class="p-2 font-medium" v-if="verified">OK</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, i) in dns" :key="i" class="border-t align-top">
                    <td class="p-2">{{ r.type }}</td>
                    <td class="p-2 font-mono break-all">{{ r.host }}</td>
                    <td class="p-2 font-mono break-all">{{ r.data }}</td>
                    <td class="p-2" v-if="verified">
                      <Icon
                        :name="r.valid ? 'lucide:check' : 'lucide:clock'"
                        :class="r.valid ? 'text-green-600' : 'text-amber-600'"
                        class="h-4 w-4"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- From-address (verified only) -->
          <div v-if="verified" class="space-y-2 max-w-md">
            <Label for="from_local">From address</Label>
            <div class="flex items-center gap-2">
              <AppInput id="from_local" v-model="fromLocal" placeholder="board" class="max-w-[180px]" :disabled="savingFrom" />
              <span class="text-sm t-text-muted">@{{ domain }}</span>
              <AppButton type="button" @click="saveFromEmail" :disabled="savingFrom">
                <Icon v-if="savingFrom" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
                Save
              </AppButton>
            </div>
            <p class="text-xs text-muted-foreground">
              Emails will be sent from <span class="font-medium">{{ (fromLocal || "noreply") }}@{{ domain }}</span>.
            </p>
          </div>

          <div class="flex gap-2 pt-2">
            <AppButton type="button" v-if="!verified" variant="outline" @click="verify" :disabled="verifying">
              <Icon v-if="verifying" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
              Verify DNS
            </AppButton>
            <AppButton type="button" variant="ghost" class="text-destructive" @click="disconnect" :disabled="disconnecting">
              <Icon v-if="disconnecting" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
              Remove domain
            </AppButton>
          </div>
        </div>
      </div>

      <template #footer>
        <template v-if="sheet === 'name'">
          <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
          <AppButton type="submit" form="sender-name-form" :disabled="savingName" data-testid="sender-name-save">
            {{ savingName ? "Saving..." : "Save" }}
          </AppButton>
        </template>
        <AppButton v-else type="button" @click="sheet = null">Done</AppButton>
      </template>
    </AppBottomSheet>
  </section>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";

const props = defineProps<{ organization: HoaOrganization }>();

const config = useRuntimeConfig();
const orgId = computed(() => props.organization.id);
const orgName = ref<string | null>(props.organization.name || null);

const fromName = ref("");
const fromLocal = ref("");
const domainInput = ref("");
const domain = ref<string | null>(null);
const verified = ref(false);
const dns = ref<Array<{ host: string; type: string; data: string; valid?: boolean }>>([]);

const savingName = ref(false);
const savingFrom = ref(false);
const authenticating = ref(false);
const verifying = ref(false);
const disconnecting = ref(false);

const sheet = ref<"name" | "domain" | null>(null);
function openSheet(which: "name" | "domain") {
  sheet.value = which;
}

const platformFrom = computed(() => config.public.fromEmail || "noreply@hoaconnect.info");
const effectiveFrom = computed(() => {
  if (verified.value && fromLocal.value && domain.value) return `${fromLocal.value}@${domain.value}`;
  return platformFrom.value;
});
const domainSummary = computed(() =>
  domain.value
    ? `${domain.value} · ${verified.value ? "Verified" : "Pending DNS"}`
    : `Not set: emails come from ${platformFrom.value}`,
);

async function loadStatus() {
  if (!orgId.value) return;
  try {
    const s = await $fetch<{
      orgName: string | null;
      fromName: string | null;
      fromEmail: string | null;
      domain: string | null;
      verified: boolean;
      dns: Array<{ host: string; type: string; data: string; valid?: boolean }>;
    }>("/api/email/sender/status", { query: { organizationId: orgId.value } });
    orgName.value = s.orgName || orgName.value;
    fromName.value = s.fromName || "";
    domain.value = s.domain;
    verified.value = s.verified;
    dns.value = s.dns || [];
    fromLocal.value = s.fromEmail ? s.fromEmail.split("@")[0] : "";
  } catch (e: any) {
    console.error("Failed to load sender status:", e);
  }
}

onMounted(loadStatus);

async function saveName() {
  savingName.value = true;
  try {
    await $fetch("/api/email/sender/settings", {
      method: "POST",
      body: { organizationId: orgId.value, fromName: fromName.value },
    });
    toast.success("Display name saved");
    sheet.value = null;
  } catch (e: any) {
    toast.error(e.data?.message || "Failed to save display name");
  } finally {
    savingName.value = false;
  }
}

async function authenticate() {
  if (!domainInput.value.trim()) {
    toast.error("Enter a domain");
    return;
  }
  authenticating.value = true;
  try {
    const r = await $fetch<{ domain: string; verified: boolean; dns: any[] }>(
      "/api/email/sender/authenticate",
      { method: "POST", body: { organizationId: orgId.value, domain: domainInput.value } }
    );
    domain.value = r.domain;
    verified.value = r.verified;
    dns.value = r.dns || [];
    toast.success("Domain added — add the DNS records, then verify.");
  } catch (e: any) {
    toast.error(e.data?.message || "Failed to authenticate domain");
  } finally {
    authenticating.value = false;
  }
}

async function verify() {
  verifying.value = true;
  try {
    const r = await $fetch<{ verified: boolean; dns: any[]; message: string }>(
      "/api/email/sender/verify",
      { method: "POST", body: { organizationId: orgId.value } }
    );
    verified.value = r.verified;
    dns.value = r.dns || dns.value;
    r.verified ? toast.success(r.message) : toast.warning(r.message);
  } catch (e: any) {
    toast.error(e.data?.message || "Failed to verify domain");
  } finally {
    verifying.value = false;
  }
}

async function saveFromEmail() {
  savingFrom.value = true;
  try {
    await $fetch("/api/email/sender/settings", {
      method: "POST",
      body: {
        organizationId: orgId.value,
        fromName: fromName.value,
        fromEmail: fromLocal.value.trim() ? `${fromLocal.value.trim()}@${domain.value}` : "",
      },
    });
    toast.success("From address saved");
  } catch (e: any) {
    toast.error(e.data?.message || "Failed to save from address");
  } finally {
    savingFrom.value = false;
  }
}

async function disconnect() {
  disconnecting.value = true;
  try {
    await $fetch("/api/email/sender/disconnect", {
      method: "POST",
      body: { organizationId: orgId.value },
    });
    domain.value = null;
    verified.value = false;
    dns.value = [];
    fromLocal.value = "";
    domainInput.value = "";
    toast.success("Sending domain removed");
  } catch (e: any) {
    toast.error(e.data?.message || "Failed to remove domain");
  } finally {
    disconnecting.value = false;
  }
}
</script>
