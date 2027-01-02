<!--
  PaperVendor: who the paper is from. Picked from the vendor directory by
  whoever may search it; anyone else types the name, and the server matches it
  to a vendor on file. A new vendor is made with the project, not here.
-->
<script setup lang="ts">
import type { PaperWizard } from "./paper-wizard";

const props = defineProps<{ orgId: string; wizard: PaperWizard; picks: boolean; fixed?: { id: string; label: string } | null }>();

const chosen = computed(() => props.wizard.vendor);
const name = computed(() => props.wizard.valueOf("vendorName") ?? "");
/** Contact details are asked only for a vendor that may be new. */
const maybeNew = computed(() => !props.fixed && !(chosen.value && "id" in chosen.value) && (!props.picks || !!chosen.value));
const contact = [
  { key: "vendorContact", label: "Who to ask for", type: "text", mode: "text", max: 120 },
  { key: "vendorPhone", label: "Their phone", type: "tel", mode: "tel", max: 60 },
  { key: "vendorEmail", label: "Their email", type: "email", mode: "email", max: 200 },
] as const;
</script>

<template>
  <div class="grid gap-4">
    <ProjectsPaperLine label="It is from" :input-id="picks || fixed ? undefined : 'pw-vendor'" :note="wizard.noteOf('vendorName')">
      <p v-if="fixed" class="t-text flex min-h-[44px] items-center text-sm sm:min-h-0" data-testid="paper-vendor-fixed">{{ fixed.label }}</p>
      <div v-else-if="chosen && 'name' in chosen" class="flex min-h-[44px] items-center justify-between gap-3 text-sm" data-testid="paper-vendor-new">
        <span class="t-text min-w-0 break-words">New: {{ chosen.name }}</span>
        <AppButton type="button" variant="ghost" size="sm" class="min-h-[44px] sm:min-h-0" aria-label="Change who it is from" @click="wizard.setVendor(null)">Change</AppButton>
      </div>
      <VendorsPicker
        v-else-if="picks"
        input-id="pw-vendor-search"
        aria-label="Search vendors"
        :org-id="orgId"
        :model-value="chosen && 'id' in chosen ? chosen.id : null"
        :label="chosen && 'id' in chosen ? chosen.label : null"
        :offer="name || undefined"
        offer-from="From the paper:"
        defer-new
        @picked="(v: { id: string; label: string } | null) => wizard.setVendor(v && { id: v.id, label: v.label })"
        @new="(n: string) => wizard.setVendor({ name: n })"
      />
      <AppInput
        v-else
        id="pw-vendor"
        :model-value="name"
        maxlength="120"
        autocomplete="off"
        placeholder="The company's name"
        class="min-h-[44px] sm:min-h-0"
        data-testid="paper-vendor-name"
        @update:model-value="(v: string | number) => wizard.setFact('vendorName', String(v))"
      />
    </ProjectsPaperLine>

    <div v-if="maybeNew" class="grid gap-4 sm:grid-cols-3" data-testid="paper-vendor-contact">
      <ProjectsPaperLine v-for="c in contact" :key="c.key" :label="c.label" :input-id="`pw-${c.key}`" :note="wizard.noteOf(c.key)">
        <AppInput
          :id="`pw-${c.key}`"
          :type="c.type"
          :inputmode="c.mode"
          :maxlength="c.max"
          :model-value="wizard.valueOf(c.key) ?? ''"
          autocomplete="off"
          class="min-h-[44px] sm:min-h-0"
          @update:model-value="(v: string | number) => wizard.setFact(c.key, String(v))"
        />
      </ProjectsPaperLine>
    </div>
  </div>
</template>
