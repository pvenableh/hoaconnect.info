/**
 * The Stripe Element's look, read from the app's theme at the moment it is
 * asked for (docs/spec-payments-owner.md §3.7). Stripe's frame cannot see the
 * page's CSS variables, so they are resolved here; `night` when the page is dark.
 */
import type { Appearance } from "@stripe/stripe-js";

/** A CSS variable as `rgb(…)`: Stripe's frame does not take every CSS colour syntax. */
function themeColor(variable: string): string | undefined {
  const probe = document.createElement("span");
  probe.style.color = `var(${variable})`;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return /^rgba?\(/.test(value) ? value : undefined;
}

export function stripeAppearance(): Appearance {
  const dark = document.documentElement.classList.contains("dark");
  const colors = {
    colorText: themeColor("--theme-text-primary"),
    colorBackground: themeColor("--theme-bg-primary"),
    colorPrimary: themeColor("--primary"),
    colorDanger: themeColor("--destructive"),
  };
  const border = themeColor("--theme-border-primary");
  return {
    theme: dark ? "night" : "stripe",
    variables: {
      ...Object.fromEntries(Object.entries(colors).filter(([, v]) => v)),
      fontFamily: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
      borderRadius: "8px",
    },
    ...(border ? { rules: { ".Input": { border: `1px solid ${border}` } } } : {}),
  };
}

/** Calls back when the page's theme flips; returns the way to stop. */
export function onThemeChange(changed: () => void): () => void {
  let dark = document.documentElement.classList.contains("dark");
  const observer = new MutationObserver(() => {
    const now = document.documentElement.classList.contains("dark");
    if (now === dark) return;
    dark = now;
    changed();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
