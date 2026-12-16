// Upload several photos one after another into whatever the builder is editing.
// A photo over the upload cap is redrawn to fit first. One that fails is named
// and the rest carry on.
import { toast } from "vue-sonner";
import { useBuilderImages } from "./useLandingBuilder";
import { WEB_PHOTO_TYPES, fitForUpload } from "../utils/photo-upload";

export function usePhotoDrop(onAdded: (ids: string[]) => void) {
  const { uploadImage } = useBuilderImages();
  const busy = ref(false);
  const status = ref("");

  async function addFiles(files: File[]) {
    const photos = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    if (!photos.length) {
      if (files.length) toast.error("Those aren't photos. Drop JPG, PNG or WebP files.");
      return;
    }
    if (busy.value) {
      toast.error("Still adding the last photos. Try again in a moment.");
      return;
    }
    busy.value = true;
    try {
      for (const [n, file] of photos.entries()) {
        status.value = photos.length > 1 ? `Adding ${n + 1} of ${photos.length}…` : "Adding photo…";
        try {
          const ready = await fitForUpload(file, { types: WEB_PHOTO_TYPES });
          if (ready.error !== undefined) {
            toast.error(ready.error);
            continue;
          }
          const id = await uploadImage(ready.file, "Section image");
          if (id) onAdded([id]);
        } catch {
          toast.error(`${file.name} couldn't be added. Try it again.`);
        }
      }
    } finally {
      busy.value = false;
      status.value = "";
    }
  }
  return { addFiles, busy, status };
}
