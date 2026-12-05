<template>
  <AppCard>
    <div class="p-6 space-y-1.5">
      <CardTitle>Organization Information</CardTitle>
      <CardDescription>
        Basic details about your HOA organization
      </CardDescription>
    </div>
    <CardContent>
      <form @submit.prevent="saveChanges" class="space-y-4">
        <!-- Maintenance Mode Toggle -->
        <div class="flex items-center justify-between p-4 rounded-lg border bg-amber-50/50 border-amber-200">
          <div class="space-y-0.5">
            <Label class="text-base font-medium">Maintenance Mode</Label>
            <p class="text-sm text-muted-foreground">
              When enabled, public content is hidden from visitors. Admins can still view and manage the site.
            </p>
          </div>
          <AppSwitch
            v-model="form.maintenance_mode"
            :disabled="isSaving"
          />
        </div>

        <!-- Organization Name -->
        <div class="space-y-2">
          <Label for="name">Organization Name</Label>
          <AppInput
            id="name"
            v-model="form.name"
            placeholder="Sunset Heights HOA"
            :disabled="isSaving"
          />
        </div>

        <!-- Legal Name -->
        <div class="space-y-2">
          <Label for="legal_name">Legal Name</Label>
          <AppInput
            id="legal_name"
            v-model="form.legal_name"
            placeholder="Sunset Heights Homeowners Association, Inc."
            :disabled="isSaving"
          />
          <p class="text-xs text-muted-foreground">
            Official legal name used for copyright notices and legal documents
          </p>
        </div>

        <!-- Property Type -->
        <div class="space-y-2">
          <Label for="type">Property Type</Label>
          <select
            id="type"
            v-model="form.type"
            class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors"
            :disabled="isSaving"
          >
            <option value="">Select property type...</option>
            <option value="residential">Residential</option>
            <option value="commercial">Commercial</option>
          </select>
          <p class="text-xs text-muted-foreground">
            The type of property this organization manages
          </p>
        </div>

        <!-- Slug (Read-only) -->
        <div class="space-y-2">
          <Label for="slug">URL Slug</Label>
          <div class="flex items-center gap-2">
            <AppInput
              id="slug"
              :modelValue="organization.slug"
              disabled
              class="bg-muted"
            />
            <AppButton
              type="button"
              variant="outline"
              size="sm"
              @click="goTo(`/${organization.slug}/admin/settings/domains`)"
            >
              <Icon name="lucide:globe" class="h-4 w-4 mr-1" />
              Domain
            </AppButton>
          </div>
          <p class="text-xs text-muted-foreground">
            Your site URL: {{ siteUrl }}
          </p>
        </div>

        <!-- Contact Email -->
        <div class="space-y-2">
          <Label for="email">Contact Email</Label>
          <AppInput
            id="email"
            v-model="form.email"
            type="email"
            placeholder="contact@yourhoa.com"
            :disabled="isSaving"
          />
        </div>

        <!-- Phone -->
        <div class="space-y-2">
          <Label for="phone">Phone Number</Label>
          <AppInput
            id="phone"
            v-model="form.phone"
            type="tel"
            placeholder="(555) 123-4567"
            :disabled="isSaving"
          />
        </div>

        <!-- Address Section -->
        <div class="pt-4 border-t">
          <h4 class="font-medium mb-4">Address</h4>

          <div class="space-y-4">
            <!-- Street Address -->
            <div class="space-y-2">
              <Label for="street_address">Street Address</Label>
              <AppInput
                id="street_address"
                v-model="form.street_address"
                placeholder="123 Main Street"
                :disabled="isSaving"
              />
            </div>

            <!-- City, State, ZIP -->
            <div class="grid grid-cols-6 gap-4">
              <div class="col-span-3 space-y-2">
                <Label for="city">City</Label>
                <AppInput
                  id="city"
                  v-model="form.city"
                  placeholder="Los Angeles"
                  :disabled="isSaving"
                />
              </div>
              <div class="col-span-1 space-y-2">
                <Label for="state">State</Label>
                <AppInput
                  id="state"
                  v-model="form.state"
                  placeholder="CA"
                  maxlength="2"
                  :disabled="isSaving"
                />
              </div>
              <div class="col-span-2 space-y-2">
                <Label for="zip">ZIP Code</Label>
                <AppInput
                  id="zip"
                  v-model="form.zip"
                  placeholder="90001"
                  :disabled="isSaving"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Fiscal year (docs/spec-finance-levels.md, Decided 10): files each financial report under its fiscal year -->
        <div class="pt-4 border-t space-y-2">
          <Label for="fiscal_year_start_month">Fiscal year starts in</Label>
          <select
            id="fiscal_year_start_month"
            v-model.number="form.fiscal_year_start_month"
            class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors"
            :disabled="isSaving"
          >
            <option v-for="(m, i) in MONTHS" :key="m" :value="i + 1">{{ m }}</option>
          </select>
          <p class="text-xs text-muted-foreground">
            Financial reports are listed by fiscal year. A fiscal year is named for the year it ends in.
          </p>
        </div>

        <!-- Display Options Section -->
        <div class="pt-4 border-t">
          <h4 class="font-medium mb-4">Display Options</h4>

          <div class="space-y-4">
            <!-- Show Board Toggle -->
            <div class="flex items-center justify-between p-4 rounded-lg border">
              <div class="space-y-0.5">
                <Label class="text-base font-medium">Show Board Members</Label>
                <p class="text-sm text-muted-foreground">
                  Display the board of directors section on your public site and navigation
                </p>
              </div>
              <AppSwitch
                v-model="form.show_board"
                :disabled="isSaving"
              />
            </div>
          </div>
        </div>

        <!-- Submit Button -->
        <div class="flex justify-end pt-4">
          <AppButton type="submit" :disabled="isSaving || !hasChanges">
            <Icon
              v-if="isSaving"
              name="lucide:loader-2"
              class="mr-2 h-4 w-4 animate-spin"
            />
            {{ isSaving ? "Saving..." : "Save Changes" }}
          </AppButton>
        </div>
      </form>
    </CardContent>
  </AppCard>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";

// Bind the Nuxt `navigateTo` global in setup so it resolves in the template
// under the core-layer type structure (vue-tsc treats bare template idents as
// component-context props). Runtime behavior is identical.
const goTo = (path: string) => navigateTo(path);

const props = defineProps<{
  organization: HoaOrganization;
}>();

const emit = defineEmits<{
  updated: [organization: HoaOrganization];
}>();

const config = useRuntimeConfig();
const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const isSaving = ref(false);

// Form data - use reactive for better nested reactivity
const form = reactive({
  name: props.organization.name || "",
  legal_name: props.organization.legal_name || "",
  type: props.organization.type || "",
  email: props.organization.email || "",
  phone: props.organization.phone || "",
  street_address: props.organization.street_address || "",
  city: props.organization.city || "",
  state: props.organization.state || "",
  zip: props.organization.zip || "",
  maintenance_mode: props.organization.maintenance_mode ?? false,
  show_board: props.organization.show_board ?? true,
  fiscal_year_start_month: Number((props.organization as any).fiscal_year_start_month) || 1,
});

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const startMonthOf = (o: HoaOrganization) => Number((o as any).fiscal_year_start_month) || 1;

// Site URL
const siteUrl = computed(() => {
  const baseUrl = config.public.appUrl || `https://${config.public.mainDomain}`;
  return `${baseUrl}/${props.organization.slug}`;
});

// Check if form has changes
const hasChanges = computed(() => {
  return (
    form.name !== (props.organization.name || "") ||
    form.legal_name !== (props.organization.legal_name || "") ||
    form.type !== (props.organization.type || "") ||
    form.email !== (props.organization.email || "") ||
    form.phone !== (props.organization.phone || "") ||
    form.street_address !== (props.organization.street_address || "") ||
    form.city !== (props.organization.city || "") ||
    form.state !== (props.organization.state || "") ||
    form.zip !== (props.organization.zip || "") ||
    form.maintenance_mode !== (props.organization.maintenance_mode ?? false) ||
    form.show_board !== (props.organization.show_board ?? true) ||
    form.fiscal_year_start_month !== startMonthOf(props.organization)
  );
});

// Hold off the silent background update while this form is dirty — a
// backgrounded client reloads itself, and that must never eat unsaved input.
useUnsavedWork().guardUnsaved(hasChanges);

// Watch for prop changes
watch(
  () => props.organization,
  (newOrg) => {
    form.name = newOrg.name || "";
    form.legal_name = newOrg.legal_name || "";
    form.type = newOrg.type || "";
    form.email = newOrg.email || "";
    form.phone = newOrg.phone || "";
    form.street_address = newOrg.street_address || "";
    form.city = newOrg.city || "";
    form.state = newOrg.state || "";
    form.zip = newOrg.zip || "";
    form.maintenance_mode = newOrg.maintenance_mode ?? false;
    form.show_board = newOrg.show_board ?? true;
    form.fiscal_year_start_month = startMonthOf(newOrg);
  },
  { deep: true }
);

// Save changes
const saveChanges = async () => {
  if (!hasChanges.value) return;

  isSaving.value = true;

  try {
    const updated = await updateOrganization(props.organization.id, {
      name: form.name,
      legal_name: form.legal_name,
      type: (form.type || null) as "residential" | "commercial" | null,
      email: form.email,
      phone: form.phone,
      street_address: form.street_address,
      city: form.city,
      state: form.state,
      zip: form.zip,
      maintenance_mode: form.maintenance_mode,
      show_board: form.show_board,
      // Only when changed: a database without the field (pnpm create:financial-reports) still saves the rest.
      ...(form.fiscal_year_start_month !== startMonthOf(props.organization) ? { fiscal_year_start_month: form.fiscal_year_start_month } : {}),
    } as Partial<HoaOrganization>);

    emit("updated", { ...props.organization, ...updated });
  } catch (error: any) {
    console.error("Failed to save organization:", error);
    toast.error(error.message || "Failed to save changes");
  } finally {
    isSaving.value = false;
  }
};
</script>
