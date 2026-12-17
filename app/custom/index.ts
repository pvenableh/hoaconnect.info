/**
 * The components behind the custom sections (core/shared/pages/custom.ts),
 * one lazy import per key: a community's section is its own chunk, fetched
 * only when a page that names it is opened. Every key of CUSTOM_SECTIONS has
 * its component here (the type below fails the build when one is missing).
 *
 * A component receives `alt` and `continues` (its band on the page, to hand to
 * PageBlocksSection) and `imageUrl(fileId, width?)` for the files its section
 * lists. It draws itself with the page blocks' pieces, in the site theme.
 */
import type { Component } from "vue";
import type { CustomSectionKey } from "#core/shared/pages/custom";

export const CUSTOM_SECTION_COMPONENTS: Record<CustomSectionKey, () => Promise<{ default: Component }>> = {
  "1033-lenox/access-control-costs": () => import("./1033-lenox/AccessControlCosts.vue"),
};
