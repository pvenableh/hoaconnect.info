<!-- A sample owner's bill: autopay on, one Pay button. Made-up figures (plan §5.4). -->
<template>
  <MarketingScreenFrame
    label="Sample owner bill: $612.00 due March 1, autopay on, with one Pay button."
  >
    <p class="t-text-tertiary text-xs">Unit 4B · due March 1</p>
    <p class="t-heading text-4xl leading-none mt-1.5 mb-3.5">$612.00</p>
    <MarketingScreenRow>
      Monthly dues
      <template #end>$540.00</template>
    </MarketingScreenRow>
    <MarketingScreenRow>
      Roof special assessment
      <template #end>$72.00</template>
    </MarketingScreenRow>
    <MarketingScreenRow muted>
      Autopay on the 1st
      <template #end><MarketingScreenTag>On</MarketingScreenTag></template>
    </MarketingScreenRow>
    <AppButton class="w-full mt-3.5" tabindex="-1" aria-hidden="true">
      Pay $612.00
    </AppButton>
  </MarketingScreenFrame>
</template>
