import type { InjectionKey } from "vue";

/** The page's image route, handed down from the section to its photos. */
export const ACCESS_IMAGE_URL: InjectionKey<(id: string, width?: number) => string> = Symbol("access-control-image-url");
