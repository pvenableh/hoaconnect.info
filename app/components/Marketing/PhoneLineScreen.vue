<!-- The building's sample phone line: a three-item menu and a new voicemail. 555 number, made-up (plan §5.4). -->
<template>
  <MarketingScreenFrame
    label="Sample building phone line with a three-item menu and a new voicemail."
  >
    <p class="t-text-tertiary text-xs">The building's line</p>
    <p class="t-heading text-3xl leading-none mt-1.5 mb-3.5">(305) 555-0133</p>
    <MarketingScreenRow>
      1 · Management office
      <template #end><span class="t-text-tertiary text-xs">Rings 9 to 5</span></template>
    </MarketingScreenRow>
    <MarketingScreenRow>
      2 · Report a problem
      <template #end><span class="t-text-tertiary text-xs">Opens a request</span></template>
    </MarketingScreenRow>
    <MarketingScreenRow>
      3 · Leave a message for the board
      <template #end><span class="t-text-tertiary text-xs">Voicemail</span></template>
    </MarketingScreenRow>
    <MarketingScreenRow muted>
      New voicemail · 0:42
      <template #end><MarketingScreenTag strong>Play</MarketingScreenTag></template>
    </MarketingScreenRow>
  </MarketingScreenFrame>
</template>
