<!-- The old site's card: an optional header over a padded body. Classes on the tag style the card. -->
<template>
  <div class="rounded-xl border border-gray-200 bg-white text-gray-900 shadow-sm">
    <div v-if="$slots.header" class="p-4 sm:p-6"><slot name="header" /></div>
    <div :class="$slots.header ? 'px-4 pb-4 sm:px-6 sm:pb-6' : 'p-4 sm:p-6'"><slot /></div>
  </div>
</template>
