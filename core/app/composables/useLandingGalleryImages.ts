import type { LandingGalleryConfig } from "#core/shared/utils/landing";

type GalleryImage = { id: string; title?: string | null; tone?: "light" | "dark" | null };

/**
 * The photos of a landing's gallery: the hand-picked list, or the ones in the
 * library folder it points at. Keyed by slug and folder, so the gallery section
 * and the closing's photo strip share one request.
 */
export async function useLandingGalleryImages(
  slug: () => string,
  gallery: () => LandingGalleryConfig | null | undefined
) {
  const isFolder = computed(() => gallery()?.source === "folder");
  const picks = computed(() => (gallery()?.images || []).join(","));
  const { data } = await useAsyncData(
    () => `landing-gallery-${slug()}-${isFolder.value ? gallery()?.folder || "root" : `picked-${picks.value}`}`,
    (): Promise<{ images: GalleryImage[] }> =>
      isFolder.value
        ? $fetch<{ images: GalleryImage[] }>("/api/landing/gallery", {
            query: { slug: slug(), folder: gallery()?.folder || undefined },
          })
        : picks.value
          ? // Hand-picked: the server adds each photo's measured tone (P3), so the dock adapts over them too.
            $fetch<{ images: GalleryImage[] }>("/api/landing/gallery", { query: { slug: slug(), picked: 1 } }).catch(() => ({ images: [] }))
          : Promise.resolve({ images: [] }),
    { watch: [isFolder, picks], default: () => ({ images: [] }) }
  );
  return computed<GalleryImage[]>(() =>
    isFolder.value
      ? data.value?.images || []
      : (gallery()?.images || []).map((id) => ({ id, title: null, tone: data.value?.images.find((i) => i.id === id)?.tone ?? null }))
  );
}
