// Liquid Glass v2, P7: thick-glass poppers grow out of their trigger.
// See core/app/composables/useGlassMorph.ts.
import { installGlassMorph } from "#core/app/composables/useGlassMorph";

export default defineNuxtPlugin(() => {
  installGlassMorph();
});
