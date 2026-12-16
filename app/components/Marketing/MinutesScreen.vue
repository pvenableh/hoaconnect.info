<!-- Sample minutes: two motions carried, quorum met, signed by the secretary and the president. Made-up data (plan §5.4). -->
<template>
  <MarketingScreenFrame
    label="Sample minutes from a February board meeting: quorum met, two motions carried, signed by the secretary and the president."
  >
    <p class="t-text-tertiary text-xs">Board meeting · February 12 · quorum met</p>
    <p class="t-heading text-3xl leading-none mt-1.5 mb-3.5">Minutes</p>
    <MarketingScreenRow>
      <span class="inline-block w-2 h-2 rounded-full t-bg-accent mr-2" />Motion: repaint the hallways
      <template #end><MarketingScreenTag>Carried 4 to 1</MarketingScreenTag></template>
    </MarketingScreenRow>
    <MarketingScreenRow>
      <span class="inline-block w-2 h-2 rounded-full t-bg-accent mr-2" />Motion: 2027 budget
      <template #end><MarketingScreenTag>Carried 5 to 0</MarketingScreenTag></template>
    </MarketingScreenRow>
    <MarketingScreenRow muted>
      Signed by the secretary
      <template #end><span class="t-text-tertiary text-xs">Feb 14</span></template>
    </MarketingScreenRow>
    <MarketingScreenRow muted>
      Signed by the president
      <template #end><span class="t-text-tertiary text-xs">Feb 15</span></template>
    </MarketingScreenRow>
  </MarketingScreenFrame>
</template>
