import { toast } from "vue-sonner";

/**
 * Copy a link to open on a computer (docs/plan-ux-rollout.md 2.8, W12.2): the
 * one action behind every "… on a computer · Copy link" line on a phone.
 *
 * `label` names the desk job ("Edit this on a computer"); `hint` is the toast's
 * second line once the link is copied. When the clipboard refuses (an insecure
 * origin, a denied permission), the toast shows the link itself to copy by hand.
 * `url` defaults to the page being read; a path or a bare `?query` is resolved
 * against it.
 */
export function useDeskLink() {
  async function copyDeskLink(label: string, hint = "Open it on a computer.", url?: string) {
    const href = !url
      ? window.location.href
      : /^https?:\/\//.test(url)
        ? url
        : new URL(url, window.location.href).toString();
    try {
      await navigator.clipboard.writeText(href);
      toast.success("Link copied", { description: hint });
    } catch {
      toast(label, { description: href });
    }
    return href;
  }
  return { copyDeskLink };
}
