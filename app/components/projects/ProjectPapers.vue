<!-- ProjectPapers: a project's proposals and contracts, with the paper wizard for whoever may add one (docs/plan-contract-to-project.md). -->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import type { ProjectRecord } from "#core/shared/vendors/history";
import { usePaperWizardAccess } from "./paper-wizard-access";
import type { ProjectChoice } from "./paper-wizard";

const props = defineProps<{ project: ProjectRow; orgId: string; /** A vendor's page opens to admins. */ linkVendors?: boolean }>();
const emit = defineEmits<{ loaded: [records: ProjectRecord[]]; changed: [] }>();

const access = usePaperWizardAccess();
const idOf = (v: unknown) => (typeof v === "string" ? v : ((v as { id?: string } | null)?.id ?? null));
const choice = computed<ProjectChoice>(() => ({
  id: String(props.project.id),
  title: props.project.title || "Untitled project",
  team: idOf(props.project.team),
  parent: idOf(props.project.parent_project),
  memberVisible: !!props.project.member_visible,
}));
const may = computed(() => access.mayOn(choice.value.team));
const open = ref(false);
const card = ref<{ reload: () => Promise<void> } | null>(null);
function made() {
  void card.value?.reload();
  emit("changed");
}
</script>

<template>
  <ProjectsProjectProposals ref="card" :project-id="choice.id" :org-id="orgId" :link-vendors="linkVendors" :adds="may" @add="open = true" @loaded="emit('loaded', $event)" />
  <ProjectsPaperWizard v-if="may" v-model:open="open" :org-id="orgId" :access="access" :project="choice" @made="made" />
</template>
