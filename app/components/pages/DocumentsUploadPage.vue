<script setup lang="ts">
/**
 * Upload one document (admin/documents/upload). The form is
 * `DocumentsUploadOneForm`, shared with the Documents page's phone Upload
 * sheet (docs/plan-ux-rollout.md W11.4): on a phone it is a native file input
 * that also takes a photo; at the desk, the drop zone.
 */
const route = useRoute();
const { navigateToOrg, buildOrgPath } = useOrgNavigation();

// The folder from ?folderId (a folder's "Upload here" at the desk).
const parentFolderId = computed(() => (route.query.folderId as string) || "");
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
        <AppPageHeader
          :back-to="buildOrgPath('/admin/documents')"
          back-label="Documents"
          title="Upload Document"
          description="Publish a file to your community. Everyone with access to its category will be able to download it."
        />

        <!-- Upload Form -->
        <AppCard>
          <CardContent class="pt-6">
            <DocumentsUploadOneForm
              :initial-folder="parentFolderId || null"
              @done="navigateToOrg('/documents')"
            />
          </CardContent>
        </AppCard>
      </PageContainer>
  </div>
</template>
