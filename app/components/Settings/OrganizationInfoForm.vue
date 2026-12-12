<!--
  Organization › General in the settings shape (docs/plan-ux-rollout.md W12.1,
  2.9 Settings): grouped inset rows, as iOS Settings. Each field group opens its
  own sheet and saves only its fields; the two switches stay inline and save as
  they flip. The same page at the desk, wider; the sheets are centred dialogs there.
-->
<template>
  <div class="space-y-6 max-w-2xl" data-testid="org-general">
    <section class="space-y-2" aria-labelledby="org-general-status">
      <h2 id="org-general-status" class="type-meta px-4">Status</h2>
      <AppGroupedList as="ul">
        <li class="org-general__switch">
          <span class="min-w-0 flex-1">
            <span class="type-card block">Maintenance mode</span>
            <span class="type-meta block">Hides public content from visitors. Admins still see and manage the site.</span>
          </span>
          <AppSwitch
            :model-value="organization.maintenance_mode ?? false"
            :disabled="savingSwitch === 'maintenance_mode'"
            aria-label="Maintenance mode"
            data-testid="org-maintenance-switch"
            @update:model-value="(v: boolean) => saveSwitch('maintenance_mode', v)"
          />
        </li>
        <li class="org-general__switch">
          <span class="min-w-0 flex-1">
            <span class="type-card block">Show board members</span>
            <span class="type-meta block">The board section on your public site and in the navigation.</span>
          </span>
          <AppSwitch
            :model-value="organization.show_board ?? true"
            :disabled="savingSwitch === 'show_board'"
            aria-label="Show board members"
            data-testid="org-show-board-switch"
            @update:model-value="(v: boolean) => saveSwitch('show_board', v)"
          />
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="org-general-about">
      <h2 id="org-general-about" class="type-meta px-4">Organization</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:building-2" :title="organization.name || 'Organization name'" :meta="summary('identity')" data-testid="org-row-identity" @click="open('identity')" /></li>
        <li><AppGroupedRow :to="domainsPath" icon="lucide:globe" title="Web address" :meta="siteUrl" /></li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="org-general-contact">
      <h2 id="org-general-contact" class="type-meta px-4">Contact</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:mail" title="Email and phone" :meta="summary('contact')" data-testid="org-row-contact" @click="open('contact')" /></li>
        <li><AppGroupedRow button icon="lucide:map-pin" title="Address" :meta="summary('address')" data-testid="org-row-address" @click="open('address')" /></li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="org-general-finance">
      <h2 id="org-general-finance" class="type-meta px-4">Finances</h2>
      <AppGroupedList as="ul">
        <li><AppGroupedRow button icon="lucide:calendar-range" title="Fiscal year" :meta="summary('fiscal')" data-testid="org-row-fiscal" @click="open('fiscal')" /></li>
      </AppGroupedList>
      <p class="type-meta px-4">Financial reports are listed by fiscal year, named for the year it ends in.</p>
    </section>

    <!-- One sheet, its body by group: each saves only its own fields. -->
    <AppBottomSheet
      :open="sheet !== null"
      :title="sheet ? SHEET_TITLE[sheet] : ''"
      size="sm"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form id="org-general-form" class="space-y-4" @submit.prevent="saveGroup">
        <template v-if="sheet === 'identity'">
          <div class="space-y-1.5">
            <Label for="org-name">Organization name</Label>
            <AppInput id="org-name" v-model="form.name" placeholder="Sunset Heights HOA" :disabled="isSaving" />
          </div>
          <div class="space-y-1.5">
            <Label for="org-legal-name">Legal name</Label>
            <AppInput id="org-legal-name" v-model="form.legal_name" placeholder="Sunset Heights Homeowners Association, Inc." :disabled="isSaving" />
            <p class="type-meta">Used for copyright notices and legal documents.</p>
          </div>
          <div class="space-y-1.5">
            <Label for="org-type">Property type</Label>
            <select id="org-type" v-model="form.type" class="org-general__select" :disabled="isSaving">
              <option value="">Not set</option>
              <option value="residential">Residential</option>
              <option value="commercial">Commercial</option>
            </select>
          </div>
        </template>

        <template v-else-if="sheet === 'contact'">
          <div class="space-y-1.5">
            <Label for="org-email">Contact email</Label>
            <AppInput id="org-email" v-model="form.email" type="email" inputmode="email" placeholder="contact@yourhoa.com" :disabled="isSaving" />
          </div>
          <div class="space-y-1.5">
            <Label for="org-phone">Phone number</Label>
            <AppInput id="org-phone" v-model="form.phone" type="tel" placeholder="(555) 123-4567" :disabled="isSaving" />
          </div>
        </template>

        <template v-else-if="sheet === 'address'">
          <div class="space-y-1.5">
            <Label for="org-street">Street address</Label>
            <AppInput id="org-street" v-model="form.street_address" placeholder="123 Main Street" autocomplete="street-address" :disabled="isSaving" />
          </div>
          <div class="grid grid-cols-6 gap-3">
            <div class="col-span-6 sm:col-span-3 space-y-1.5">
              <Label for="org-city">City</Label>
              <AppInput id="org-city" v-model="form.city" placeholder="Los Angeles" :disabled="isSaving" />
            </div>
            <div class="col-span-2 sm:col-span-1 space-y-1.5">
              <Label for="org-state">State</Label>
              <AppInput id="org-state" v-model="form.state" placeholder="CA" maxlength="2" :disabled="isSaving" />
            </div>
            <div class="col-span-4 sm:col-span-2 space-y-1.5">
              <Label for="org-zip">ZIP code</Label>
              <AppInput id="org-zip" v-model="form.zip" placeholder="90001" inputmode="numeric" :disabled="isSaving" />
            </div>
          </div>
        </template>

        <template v-else-if="sheet === 'fiscal'">
          <div class="space-y-1.5">
            <Label for="org-fiscal">Fiscal year starts in</Label>
            <select id="org-fiscal" v-model.number="form.fiscal_year_start_month" class="org-general__select" :disabled="isSaving">
              <option v-for="(m, i) in MONTHS" :key="m" :value="i + 1">{{ m }}</option>
            </select>
            <p class="type-meta">A fiscal year is named for the year it ends in.</p>
          </div>
        </template>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="submit" form="org-general-form" :disabled="isSaving || !groupChanged" data-testid="org-general-save">
          {{ isSaving ? "Saving..." : "Save" }}
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import {
  MONTHS,
  orgGeneralForm,
  orgGeneralPatch,
  orgGeneralSummary,
  type OrgGeneralGroup,
} from "#core/shared/settings/org-general";

const props = defineProps<{
  organization: HoaOrganization;
}>();

const emit = defineEmits<{
  updated: [organization: HoaOrganization];
}>();

const config = useRuntimeConfig();
const { buildOrgPath } = useOrgNavigation();
const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const SHEET_TITLE: Record<OrgGeneralGroup, string> = {
  identity: "Organization",
  contact: "Email and phone",
  address: "Address",
  fiscal: "Fiscal year",
};

const sheet = ref<OrgGeneralGroup | null>(null);
const isSaving = ref(false);
const savingSwitch = ref<"maintenance_mode" | "show_board" | null>(null);

// The sheet edits a copy; the rows read what is on file.
const form = reactive(orgGeneralForm(props.organization as any));
const onFile = computed(() => orgGeneralForm(props.organization as any));
const summary = (g: OrgGeneralGroup) => orgGeneralSummary(g, onFile.value);

const siteUrl = computed(() => {
  const baseUrl = config.public.appUrl || `https://${config.public.mainDomain}`;
  return `${baseUrl}/${props.organization.slug}`;
});
const domainsPath = computed(() => buildOrgPath("/admin/settings/domains"));

const groupChanged = computed(() =>
  sheet.value ? Object.keys(orgGeneralPatch(sheet.value, form, props.organization as any)).length > 0 : false,
);

// Hold off the silent background update while a sheet holds unsaved edits.
useUnsavedWork().guardUnsaved(groupChanged);

function open(group: OrgGeneralGroup) {
  Object.assign(form, orgGeneralForm(props.organization as any));
  sheet.value = group;
}

async function saveGroup() {
  if (!sheet.value) return;
  const patch = orgGeneralPatch(sheet.value, form, props.organization as any);
  if (!Object.keys(patch).length) {
    sheet.value = null;
    return;
  }
  isSaving.value = true;
  try {
    const updated = await updateOrganization(props.organization.id, patch as Partial<HoaOrganization>);
    emit("updated", { ...props.organization, ...updated });
    sheet.value = null;
  } catch (error: any) {
    console.error("Failed to save organization:", error);
    toast.error(error.message || "Failed to save changes");
  } finally {
    isSaving.value = false;
  }
}

async function saveSwitch(field: "maintenance_mode" | "show_board", value: boolean) {
  savingSwitch.value = field;
  try {
    const updated = await updateOrganization(props.organization.id, { [field]: value } as Partial<HoaOrganization>);
    emit("updated", { ...props.organization, ...updated, [field]: value });
  } catch (error: any) {
    console.error("Failed to save organization:", error);
    toast.error(error.message || "Failed to save changes");
  } finally {
    savingSwitch.value = null;
  }
}
</script>

<style scoped>
.org-general__switch {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
.org-general__select {
  display: flex;
  height: 2.5rem;
  width: 100%;
  border-radius: var(--radius-md, 0.5rem);
  border: 1px solid var(--theme-border-primary);
  background: transparent;
  padding: 0 0.75rem;
  font: inherit;
  color: inherit;
}
</style>
