<!--
  MembersAiAccess — "Assistant access" on a member's record and editor sheet:
  what they can use, why, and the same override control as the settings page.

  Admin or billing account owner only. It reads GET /api/org/ai-access?member=
  and renders nothing when that refuses, so a role never sees a control it
  cannot use.
-->
<script setup lang="ts">
import MembersAiAccessLines from "~/components/Members/AiAccessLines.vue";
import MembersAiAccessSheet from "~/components/Members/AiAccessSheet.vue";
import type { AiOrg, AiPolicy } from "#core/shared/ai/access";
import type { AiPerson } from "#core/shared/ai/people";

const props = defineProps<{ orgId: string; member: string }>();

interface Read {
  org: AiOrg;
  policy: AiPolicy;
  person: AiPerson;
}

const { data } = await useAsyncData<Read | null>(
  `member-ai-access-${props.member}`,
  () => $fetch<Read>("/api/org/ai-access", { query: { orgId: props.orgId, member: props.member } }).catch(() => null),
  { watch: [() => props.member], server: false },
);

const org = computed<AiOrg>(() => ({ ...data.value?.org, ai_access: data.value?.policy }));
const sheetOpen = ref(false);
function onSaved(person: AiPerson) {
  if (data.value) data.value = { ...data.value, person };
}
</script>

<template>
  <section v-if="data" class="grid gap-2" data-testid="member-ai-access">
    <h2 class="type-section">Assistant access</h2>
    <MembersAiAccessLines :org="org" :person="data.person" />
    <p v-if="data.person.admin" class="type-meta">Admins always have access.</p>
    <div v-else>
      <AppButton type="button" variant="outline" size="sm" data-testid="member-ai-access-change" @click="sheetOpen = true">
        Change access
      </AppButton>
    </div>
    <MembersAiAccessSheet v-if="!data.person.admin" v-model:open="sheetOpen" :org-id="orgId" :org="org" :person="data.person" @saved="onSaved" />
  </section>
</template>
