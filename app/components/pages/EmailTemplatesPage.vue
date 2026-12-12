<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { HoaEmailTemplate } from "#core/types/directus";

const { navigateToOrg, buildOrgPath } = useOrgNavigation();
const comms = useCommsBase();
const emailTemplates = useEmailTemplates();
const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);

const templates = ref<HoaEmailTemplate[]>([]);
const loading = ref(true);

const load = async () => {
  if (!orgId.value) return;
  loading.value = true;
  try {
    templates.value = await emailTemplates.listForOrg(orgId.value);
  } catch (e: any) {
    toast.error(e.message || "Failed to load templates");
  } finally {
    loading.value = false;
  }
};

watch(orgId, load, { immediate: true });

const typeBadge = (type?: string | null) => {
  const map: Record<string, string> = {
    basic: "t-bg-subtle t-text-secondary",
    alert: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-200",
    newsletter: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200",
    announcement: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-200",
    reminder: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200",
    notice: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200",
  };
  return map[type || "basic"] || map.basic;
};

const isOwned = (tpl: HoaEmailTemplate) => emailTemplates.isOwnedBy(tpl, orgId.value || "");

// Delete
const toDelete = ref<HoaEmailTemplate | null>(null);
const deleting = ref(false);
const confirmDelete = (tpl: HoaEmailTemplate) => (toDelete.value = tpl);
const doDelete = async () => {
  if (!toDelete.value) return;
  deleting.value = true;
  try {
    await emailTemplates.remove(toDelete.value.id);
    templates.value = templates.value.filter((t) => t.id !== toDelete.value!.id);
    toast.success("Template deleted");
    toDelete.value = null;
  } catch (e: any) {
    toast.error(e.message || "Failed to delete template");
  } finally {
    deleting.value = false;
  }
};

// Phones (plan W9.5, §2.8): pick a template and use it. Delete (and any
// template editing) stays at a computer; the phone shows one line with
// Copy link instead.
const phone = usePhoneLayout();
const picked = ref<HoaEmailTemplate | null>(null);

const typeLabel = (type?: string | null) => {
  const t = type || "basic";
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const updatedLabel = (tpl: HoaEmailTemplate) => {
  if (!tpl.date_updated) return null;
  const d = new Date(tpl.date_updated);
  if (Number.isNaN(d.getTime())) return null;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `Updated ${d.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })}`;
};
const rowMeta = (tpl: HoaEmailTemplate) =>
  [typeLabel(tpl.email_type), isOwned(tpl) ? null : "Global", updatedLabel(tpl)].filter(Boolean).join(" · ");

// The compose route takes `?template=<id>` and starts a new email from it
// (W9.2): a plain template opens the phone notice, a designed one its send view.
const useTemplate = (tpl: HoaEmailTemplate) =>
  navigateToOrg(comms.path(`/compose?template=${encodeURIComponent(tpl.id)}`));

async function copyPageLink() {
  const url = window.location.href;
  try {
    await navigator.clipboard.writeText(url);
    toast.success("Link copied", { description: "Open it on a computer to edit templates." });
  } catch {
    toast("Edit templates on a computer", { description: url });
  }
}

useSeoMeta({ title: "Email Templates" });
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <CommunicationsTabs />
      <AppPageHeader
        :back-to="buildOrgPath('/admin/communications')"
        back-label="Communications"
        title="Email Templates"
        description="Reusable starting points for your emails. Save one from the composer with “Save as template”."
      >
        <template #actions>
          <AppButton class="rounded-md" @click="navigateToOrg(comms.path('/compose'))">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            New email
          </AppButton>
        </template>
      </AppPageHeader>

      <div v-if="loading" class="flex items-center justify-center py-16">
        <Icon name="lucide:loader-2" class="w-7 h-7 animate-spin t-text-muted" />
      </div>

      <div v-else-if="templates.length === 0" class="ios-card">
        <AppEmptyState
          icon="lucide:layout-template"
          title="No templates yet"
          description="Templates are made in the composer, not here — write an email you expect to send again, then choose “Save as template”."
        >
          <AppButton class="rounded-md" @click="navigateToOrg(comms.path('/compose'))">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            Compose an email
          </AppButton>
        </AppEmptyState>
      </div>

      <!-- Phone: pick a template, use it. Editing is desk-only (§2.8). -->
      <template v-else-if="phone">
        <AppGroupedList as="ul" data-testid="template-rows">
          <li v-for="tpl in templates" :key="tpl.id">
            <AppGroupedRow
              button
              data-testid="template-row"
              :title="tpl.name"
              :meta="rowMeta(tpl)"
              @click="picked = tpl"
            />
          </li>
        </AppGroupedList>
        <div class="flex items-center justify-between gap-3 px-1" data-testid="templates-desk-only">
          <p class="type-meta">Edit templates on a computer</p>
          <AppButton size="sm" variant="outline" class="rounded-md shrink-0" @click="copyPageLink">
            <Icon name="lucide:link" class="w-3.5 h-3.5 mr-1.5" />
            Copy link
          </AppButton>
        </div>
      </template>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div v-for="tpl in templates" :key="tpl.id" class="ios-card p-4 flex flex-col">
          <div class="flex items-center gap-2 mb-1">
            <span class="font-semibold t-text truncate">{{ tpl.name }}</span>
            <span class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded-md" :class="typeBadge(tpl.email_type)">
              {{ tpl.email_type }}
            </span>
            <span v-if="!isOwned(tpl)" class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200">
              Global
            </span>
          </div>
          <p v-if="tpl.description" class="text-sm t-text-muted line-clamp-2">{{ tpl.description }}</p>
          <p v-if="tpl.subject" class="text-xs t-text-muted mt-1 truncate">Subject: {{ tpl.subject }}</p>

          <div class="flex gap-2 mt-auto pt-3">
            <AppButton size="sm" variant="outline" class="rounded-md flex-1" data-testid="template-use" @click="useTemplate(tpl)">
              <Icon name="lucide:pencil" class="w-3.5 h-3.5 mr-1.5" />
              Use
            </AppButton>
            <AppButton
              v-if="isOwned(tpl)"
              size="sm"
              variant="ghost"
              class="rounded-md w-9 h-9 p-0"
              aria-label="Delete template"
              data-testid="template-delete"
              @click="confirmDelete(tpl)"
            >
              <Icon name="lucide:trash-2" class="w-4 h-4 text-destructive" />
            </AppButton>
          </div>
        </div>
      </div>
    </PageContainer>

    <!-- Phone: a picked template, and the one verb -->
    <AppBottomSheet
      :open="!!picked"
      :title="picked?.name"
      :description="picked ? rowMeta(picked) : undefined"
      @update:open="(v: boolean) => { if (!v) picked = null }"
    >
      <div v-if="picked" class="space-y-1" data-testid="template-sheet">
        <p v-if="picked.subject" class="text-sm t-text">Subject: {{ picked.subject }}</p>
        <p v-if="picked.description" class="text-sm t-text-muted">{{ picked.description }}</p>
      </div>
      <template #footer>
        <AppButton v-if="picked" class="w-full rounded-md" data-testid="template-sheet-use" @click="useTemplate(picked)">
          Use this template
        </AppButton>
      </template>
    </AppBottomSheet>

    <!-- Delete confirm -->
    <Dialog :open="!!toDelete" @update:open="(v) => { if (!v) toDelete = null }">
      <AppDialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete template?</DialogTitle>
          <DialogDescription>
            "{{ toDelete?.name }}" will be permanently removed. Emails already sent are unaffected.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <AppButton variant="outline" @click="toDelete = null">Cancel</AppButton>
          <AppButton variant="destructive" :disabled="deleting" @click="doDelete">
            <Icon v-if="deleting" name="lucide:loader-2" class="w-4 h-4 mr-2 animate-spin" />
            Delete
          </AppButton>
        </DialogFooter>
      </AppDialogContent>
    </Dialog>
  </div>
</template>
