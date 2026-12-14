<!--
  LawReserveTransferNote — the transfer sheet's line when reserve money would
  move to Operating, citing the statute the community's law names
  (docs/spec-fund-routing.md §3.2). Says nothing for any other move or law.
-->
<script setup lang="ts">
import { reserveTransferLine, rulesLawOf } from "#core/shared/law/governing-law";

const props = defineProps<{ orgId: string; fromKind: string | null | undefined; toKind: string | null | undefined }>();

const { data: law } = useGoverningLaw(() => props.orgId);
const note = computed(() => (law.value ? reserveTransferLine(rulesLawOf(law.value), props.fromKind, props.toKind) : null));
</script>

<template>
  <p v-if="note" class="text-sm text-warning" data-testid="reserve-transfer-law">{{ note.line }}</p>
</template>
