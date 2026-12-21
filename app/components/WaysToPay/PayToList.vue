<!-- "Where the money is sent": one row per account, with the funds that use it. -->
<script setup lang="ts">
import { changedLine, type PayToView, type WaysSettings } from "./ways-settings";

const props = defineProps<{ settings: WaysSettings }>();
const emit = defineEmits<{ edit: [account: PayToView | null] }>();

const active = computed(() => props.settings.payTo.filter((a) => a.status !== "archived"));
const fundsOf = (a: PayToView) => {
  const own = props.settings.funds.filter((f) => f.payTo === a.id || (a.is_default && !f.payTo)).map((f) => f.name);
  return own.join(", ") || "No fund uses it";
};
const metaOf = (a: PayToView) => [a.zelle_address, a.check_payee, active.value.length > 1 ? fundsOf(a) : null, changedLine(a)].filter(Boolean).join(" · ") || "No details yet";
</script>

<template>
  <div class="space-y-2">
    <AppGroupedList v-if="active.length" as="ul">
      <li v-for="a in active" :key="a.id">
        <AppGroupedRow v-if="settings.access.admin" button icon="lucide:mail" :title="a.name ?? 'Account'" :meta="metaOf(a)" @click="emit('edit', a)" />
        <AppGroupedRow v-else icon="lucide:mail" :title="a.name ?? 'Account'" :meta="metaOf(a)" />
      </li>
    </AppGroupedList>
    <p v-else class="type-meta px-4">{{ settings.setup === "other_system" ? "Your other system takes the payments, so nothing is needed here." : "No account yet. Add where members send Zelle payments and checks." }}</p>
    <template v-if="settings.access.admin">
      <AppButton type="button" variant="outline" size="sm" data-testid="pay-to-add" @click="emit('edit', null)">
        {{ active.length ? "Add Another Account" : "Add an Account" }}
      </AppButton>
      <p v-if="active.length" class="type-meta px-4">Only if a fund has its own bank account.</p>
    </template>
    <p v-else class="type-meta px-4">Only an admin can change where money is sent.</p>
  </div>
</template>
