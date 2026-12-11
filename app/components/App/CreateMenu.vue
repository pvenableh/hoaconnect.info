<!--
  AppCreateMenu — the Nav's one "+ New" pill (Earnest's AppCreateMenu). From
  1024px it is Earnest's header "+": the glyph alone in the --chrome-btn box.

  Lists the create verbs this viewer may run here — the gated list from
  useCreateVerbs, never one of its own — and runs the one picked: it navigates
  to the page that owns the form, which opens it (useCreateIntent). Renders
  nothing when there is nothing to create (members, previewing the member view).
-->
<script setup lang="ts">
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const { verbs, run } = useCreateVerbs();
</script>

<template>
  <DropdownMenu v-if="verbs.length">
    <DropdownMenuTrigger
      class="header-pill header-pill--wide create-menu inline-flex items-center gap-1.5 text-sm font-medium"
      title="Create"
      aria-label="Create new"
      data-create-menu
    >
      <Icon name="lucide:plus" class="size-4 lg:size-5" />
      <span class="hidden sm:inline lg:hidden">New</span>
    </DropdownMenuTrigger>
    <AppDropdownMenuContent align="end" class="w-56">
      <DropdownMenuLabel class="type-micro">Create</DropdownMenuLabel>
      <DropdownMenuItem
        v-for="v in verbs"
        :key="v.id"
        class="cursor-pointer gap-2"
        :data-create-verb="v.id"
        @select="run(v.id)"
      >
        <Icon :name="v.icon" class="size-4 text-muted-foreground" />
        {{ v.label }}
      </DropdownMenuItem>
    </AppDropdownMenuContent>
  </DropdownMenu>
</template>

<style scoped>
/* From 1024px, Earnest's header create: no fill, no rim, the glyph in the
   shared --chrome-btn box (App/Nav.vue). The header pill's ::after keeps the
   --target-min hit area; focus and open keep the accent ring. */
@media (min-width: 1024px) {
  .header-pill.create-menu {
    width: var(--chrome-btn, 34px);
    height: var(--chrome-btn, 34px);
    padding: 0;
    justify-content: center;
    background: transparent;
    box-shadow: none;
  }
  .header-pill.create-menu:hover {
    color: var(--theme-text-primary);
    background: transparent;
    box-shadow: none;
  }
  .header-pill.create-menu:focus-visible,
  .header-pill.create-menu[data-state="open"] {
    color: var(--theme-text-primary);
    box-shadow: 0 0 0 2px var(--theme-accent-primary);
  }
}
</style>
