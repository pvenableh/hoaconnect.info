<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HoaDocument } from "#core/types/directus";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const { buildOrgPath } = useOrgNavigation();
const { list: listDocuments } = useDirectusItems("hoa_documents");
const { getAuthUrl } = useDirectusFiles();

// No initTheme() here. This page is `layout: "auth"` — a workspace surface — and
// the layout owns the <html> theme. The call used to add `theme-modern-light` on
// top of `theme-app` and, because it wrote the class directly rather than through
// useHead, nothing ever took it off again: one visit here left the public theme
// class on <html> for the rest of the SPA session, including on every admin page
// you visited afterwards. Measured, not inferred.

const { selectedOrgId, isAdmin, isBoardMember, isMember } = await useSelectedOrg();
const isBoard = computed(() => isAdmin.value || isBoardMember.value);
const documentId = computed(() => route.params.id as string);

// Opening the thing marks the bell row about it read. `status: "archived"` is
// durable, so this clears on the member's phone too, and the dock badge and the
// bell both recompute off the same list.
useMarkItemRead("hoa_documents", documentId);

const { data: doc, status } = await useAsyncData(
  `document-${documentId.value}`,
  async () => {
    if (!selectedOrgId.value || !documentId.value) return null;
    const result = await listDocuments({
      fields: [
        "id",
        "title",
        "status",
        "date_published",
        "date_created",
        "document_category.id",
        "document_category.name",
        "document_category.slug",
        "file.id",
        "file.filename_download",
        "file.type",
        "file.filesize",
      ],
      filter: {
        id: { _eq: documentId.value },
        organization: { _eq: selectedOrgId.value },
        status: { _eq: "published" },
      },
      limit: 1,
    });
    return ((result || [])[0] as HoaDocument) || null;
  },
  { watch: [documentId, selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const categoryName = computed(() => {
  const cat = doc.value?.document_category;
  return typeof cat === "object" && cat ? cat.name : null;
});

const fileMeta = computed(() =>
  typeof doc.value?.file === "object" ? doc.value?.file : null
);

const isImage = computed(() => fileMeta.value?.type?.startsWith("image/"));
const isPdf = computed(() => fileMeta.value?.type?.includes("pdf"));

const previewUrl = computed(() => {
  const fileId = fileMeta.value?.id;
  return fileId ? getAuthUrl(fileId) : null;
});

function formatDate(dateString: string | null | undefined): string {
  if (!dateString) return "";
  return new Date(dateString).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

// "Bylaws · March 3, 2026 · 240 KB", as the header's facts sentence.
const docFacts = computed(() => {
  const d = doc.value;
  if (!d) return [];
  const out: { value: string; noun: string }[] = [];
  if (categoryName.value) out.push({ value: categoryName.value, noun: "" });
  const when = formatDate(d.date_published || d.date_created);
  if (when) out.push({ value: when, noun: "" });
  if (fileMeta.value?.filesize) out.push({ value: formatSize(fileMeta.value.filesize), noun: "" });
  return out;
});

function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(size >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

const { trackDownload } = useActivityTracker();

const downloadDocument = async () => {
  try {
    const file = doc.value?.file;
    if (!file) {
      toast.error("No file attached to this document");
      return;
    }
    const fileId = typeof file === "string" ? file : file.id;
    const fileUrl = getAuthUrl(fileId);
    const response = await fetch(fileUrl);
    if (!response.ok) throw new Error("Failed to fetch file");

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const filename =
      typeof file === "object"
        ? file.filename_download
        : doc.value?.title || "document";
    link.download = filename || "document";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);

    if (doc.value?.id) {
      trackDownload({ targetId: doc.value.id, label: doc.value.title || filename || "document" });
    }
  } catch (error) {
    console.error("Failed to download document:", error);
    toast.error("Failed to download document");
  }
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
        <!-- The page's title, its file facts and Download, in the shared header
             (docs/plan-ux-rollout.md W1.7): the large title collapses into the bar. -->
        <AppPageHeader
          :title="doc?.title || 'Document'"
          :back-to="buildOrgPath('/documents')"
          back-label="All documents"
          :facts="docFacts"
          :primary="doc ? { label: 'Download', icon: 'heroicons:arrow-down-tray', testid: 'document-download', onSelect: downloadDocument } : undefined"
        />

        <!-- Loading -->
        <div v-if="pending" class="py-24 flex justify-center">
          <div class="spinner-ios" />
        </div>

        <!-- Not found -->
        <AppCard v-else-if="!doc">
          <CardContent class="py-16 text-center">
            <div
              class="w-16 h-16 rounded-full t-bg-subtle flex items-center justify-center mx-auto mb-4"
            >
              <Icon name="heroicons:document" class="h-8 w-8 t-text-muted" />
            </div>
            <h3 class="text-lg font-medium t-text t-heading mb-2">
              Document not found
            </h3>
            <p class="t-text-muted">
              This document may have been removed or is no longer available.
            </p>
          </CardContent>
        </AppCard>

        <!-- Document detail -->
        <template v-else>
          <!-- Inline preview -->
          <div v-if="previewUrl && isImage" class="ios-card p-2 overflow-hidden">
            <img
              :src="previewUrl"
              :alt="doc.title || 'Document'"
              class="w-full h-auto rounded-xl"
            />
          </div>
          <div
            v-else-if="previewUrl && isPdf"
            class="ios-card p-0 overflow-hidden"
          >
            <iframe
              :src="previewUrl"
              :title="doc.title || 'Document'"
              class="w-full h-[70vh] rounded-2xl"
            />
          </div>

          <!-- Conversation (Phase 5 substrate on an existing entity) -->
          <div class="ios-card p-6">
            <CommentsCommentThread
              :target-collection="'hoa_documents'"
              :target-id="doc.id"
              :organization-id="selectedOrgId"
              :is-board="isBoard"
              :is-member="isMember"
            />
          </div>
        </template>
    </PageContainer>
  </div>
</template>
