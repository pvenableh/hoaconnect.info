<!-- What a member sees for the settings on the page: the real card, a sample bill. -->
<script setup lang="ts">
import { previewWays, type WaysSettings } from "./ways-settings";

const props = defineProps<{ settings: WaysSettings; instructions: string | null }>();
const ways = computed(() => previewWays(props.settings, props.instructions));
const phone = usePhoneLayout();
const open = ref(false);
</script>

<template>
  <section class="space-y-2" aria-labelledby="ways-preview">
    <h2 id="ways-preview" class="type-meta px-4">What a member sees</h2>
    <template v-if="phone">
      <AppButton type="button" variant="outline" @click="open = true">Show What Members See</AppButton>
      <AppBottomSheet v-model:open="open" title="What a member sees" :confirm-discard="false">
        <PaymentWaysToPayCard :ways="ways" />
      </AppBottomSheet>
    </template>
    <template v-else>
      <PaymentWaysToPayCard :ways="ways" />
    </template>
    <p v-if="ways.empty || !ways.order.length" class="type-meta px-4">Members see no way to pay yet. Switch one on and fill in its details.</p>
  </section>
</template>
