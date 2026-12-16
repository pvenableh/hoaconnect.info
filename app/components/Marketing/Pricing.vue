<!--
  Pricing (plan §3.8): the priced bands and Enterprise, read live from Directus
  with ~/config/marketing-pricing as the fallback; one line of add-ons whose
  names and prices come from the add-on registry; one sentence on assistant
  credits; Signature as one line with Contact Us.
-->
<template>
  <section :id="copy.id" class="mk-pricing border-t t-border t-bg text-center">
    <div class="max-w-6xl mx-auto px-4 sm:px-6">
      <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
        {{ copy.eyebrow }}
      </p>
      <h2
        class="t-heading font-light tracking-tight leading-[1.1] mt-4 mb-8 text-[clamp(2rem,4.4vw,3rem)]"
      >
        {{ copy.headline }}
      </h2>

      <p v-if="pending" class="t-text-secondary py-12">{{ copy.loading }}</p>
      <p v-else-if="error" class="t-text-secondary py-12">{{ copy.failed }}</p>

      <template v-else>
        <div class="flex items-center justify-center gap-3 mb-8">
          <AppButton
            size="sm"
            :variant="billingAnnual ? 'outline' : undefined"
            :aria-pressed="!billingAnnual"
            @click="billingAnnual = false"
          >
            {{ copy.monthly }}
          </AppButton>
          <AppButton
            size="sm"
            :variant="billingAnnual ? undefined : 'outline'"
            :aria-pressed="billingAnnual"
            @click="billingAnnual = true"
          >
            {{ copy.annual }}
          </AppButton>
          <span class="text-xs uppercase tracking-wider t-text-tertiary">{{ copy.annualNote }}</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5 text-left">
          <div
            v-for="tier in tiers"
            :key="tier.slug"
            class="t-card border t-border p-5 flex flex-col"
          >
            <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
              {{ tier.name }}
              <span v-if="tier.featured" class="t-text-accent"> · {{ copy.popular }}</span>
            </p>
            <template v-if="tier.contactOnly">
              <p class="t-heading text-3xl mt-1.5 mb-0.5">{{ copy.contactPrice }}</p>
              <p class="text-sm t-text-tertiary">{{ copy.customPricing }}</p>
            </template>
            <template v-else>
              <p class="t-heading text-3xl mt-1.5 mb-0.5">
                ${{ money(billingAnnual ? tier.annual : tier.monthly) }}
                <span class="text-sm t-text-secondary">{{ billingAnnual ? "/yr" : "/mo" }}</span>
              </p>
              <p class="text-sm t-text-tertiary">{{ copy.perBuilding }}</p>
              <p v-if="tier.onboarding" class="text-sm t-text-secondary mt-1">
                + ${{ money(tier.onboarding) }} one-time setup
              </p>
              <p v-if="tier.includedAiValueUsd" class="text-sm t-text-secondary">
                ~${{ tier.includedAiValueUsd }} of AI included / mo
              </p>
            </template>
            <p class="text-sm t-text-tertiary mt-1">{{ tier.unitRange }}</p>

            <ul class="list-none p-0 mt-4 mb-5 space-y-2 text-sm t-text-secondary grow">
              <li v-for="feature in tier.features.slice(0, 5)" :key="feature">
                {{ feature }}
              </li>
            </ul>
            <AppButton
              :variant="tier.featured ? undefined : 'outline'"
              class="w-full"
              @click="toClose"
            >
              {{ tier.contactOnly ? copy.contact : copy.getStarted }}
            </AppButton>
          </div>
        </div>
      </template>

      <p class="mt-6 text-sm t-text-secondary">
        {{ copy.addonsLead }}
        <template v-for="(addon, i) in addons" :key="addon.key">
          <span v-if="i"> · </span>
          <span class="t-text">{{ addon.name }}</span>,
          ${{ billingAnnual ? addon.yearlyPrice : addon.monthlyPrice }}{{ billingAnnual ? "/yr" : "/mo" }}
        </template>
      </p>
      <p class="mt-2 text-sm t-text-secondary">{{ creditsLine }}</p>
      <p class="mt-2 text-sm t-text-secondary">
        {{ copy.signatureLead }} ${{ money(signature.fromUsd) }}.
        <button
          type="button"
          class="underline underline-offset-4 t-text"
          @click="toClose"
        >
          {{ copy.contact }}
        </button>
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ADDONS } from "#core/shared/billing/addons";
import { CREDIT_PACKS } from "#core/shared/ai/credits";
import { SIGNATURE as signature } from "~/config/marketing-pricing";
import { MARKETING_PRICING as copy } from "~/config/marketing-copy";

const { tiers, pending, error } = await useMarketingPricing();
const billingAnnual = ref(false);

// Phone line and Building access only; Cameras and Custom voice stay off the page (plan §5.5).
const addons = [ADDONS.phone_line, ADDONS.connection_access];

// One sentence on credits, built from the packs so no price is typed here.
const packPrices = CREDIT_PACKS.map((p) => `$${p.priceUsd}`);
const creditsLine = `Every plan includes assistant credits each month. Top-up packs are ${packPrices
  .slice(0, -1)
  .join(", ")} or ${packPrices[packPrices.length - 1]}.`;

function toClose() {
  document.getElementById("close")?.scrollIntoView({ behavior: "smooth" });
}
</script>

<style scoped>
.mk-pricing {
  padding: 80px 0;
}
@media (min-width: 821px) {
  .mk-pricing {
    padding: 96px 0;
  }
}
</style>
