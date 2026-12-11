// The home's ambient backdrop: which look, or none (owner decision ii, revised
// 2026-12-11: on behind the new home for every role, and the person can turn it off).
//
// The choice follows the ACCOUNT (`app_prefs.home.ambient`), the way the tile
// layout does, and the device keeps a copy in localStorage as the instant first
// read. A stored account value is a choice made on some device and wins; no
// account value means none was made, and the device's own copy stands (so a
// choice made before this moved to the account is not lost).
//
// Reading storage is deferred to `onNuxtReady`: reading it during the hydration
// render would make the client's first paint diverge from SSR for anybody whose
// stored value is not the default, which is a hydration mismatch by
// construction.

export type AmbientStyle = "waves" | "orbs" | "off";

const AMBIENT_KEY = "hoa.home.ambient";

/** Cycle order for the single control. Waves first — it is the default. */
const CYCLE: AmbientStyle[] = ["waves", "orbs", "off"];

const LABELS: Record<AmbientStyle, string> = {
  waves: "Waves",
  orbs: "Orbs",
  off: "Off",
};

const ICONS: Record<AmbientStyle, string> = {
  waves: "i-lucide-waves",
  orbs: "i-lucide-circle",
  off: "i-lucide-circle-slash",
};

export function normalizeAmbient(raw: string | null | undefined): AmbientStyle {
  if (raw === "orbs" || raw === "off" || raw === "waves") return raw;
  return "waves";
}

/**
 * The stored preference, or the default. Exported so the read is testable
 * without a client runtime — the composable itself only performs it inside
 * `onNuxtReady`, which never runs under plain vitest.
 */
export function readStoredAmbient(): AmbientStyle {
  try {
    return normalizeAmbient(localStorage.getItem(AMBIENT_KEY));
  } catch {
    // Private mode — stay on the default rather than throwing on a page load.
    return "waves";
  }
}

export function nextAmbient(style: AmbientStyle): AmbientStyle {
  const i = CYCLE.indexOf(style);
  return CYCLE[(i + 1) % CYCLE.length]!;
}

function writeDevice(next: AmbientStyle) {
  try {
    localStorage.setItem(AMBIENT_KEY, next);
  } catch {
    /* fine */
  }
}

/**
 * The account's choice over the device's: the account's when it has one, else
 * the device's. Pure, for the test.
 */
export function resolveAmbient(account: unknown, device: AmbientStyle): AmbientStyle {
  return account === "waves" || account === "orbs" || account === "off" ? account : device;
}

export function useHomeAmbient() {
  const style = useState<AmbientStyle>("home-ambient", () => "waves");
  const hydrated = useState<boolean>("home-ambient-hydrated", () => false);
  const account = useAccountAppPrefs();

  if (import.meta.client && !hydrated.value) {
    hydrated.value = true;
    onNuxtReady(() => {
      style.value = readStoredAmbient();
      account.load();
    });
  }

  // When the account answers, its choice wins and the device keeps a copy.
  watch(
    () => account.prefs.value?.home?.ambient,
    (fromAccount) => {
      if (fromAccount === undefined) return;
      const next = resolveAmbient(fromAccount, style.value);
      if (next !== style.value) style.value = next;
      writeDevice(next);
    },
    { immediate: true },
  );

  function set(next: AmbientStyle) {
    style.value = next;
    writeDevice(next);
    if (account.prefs.value) account.prefs.value = { ...account.prefs.value, home: { ...account.prefs.value.home, ambient: next } };
    if (import.meta.client) {
      $fetch("/api/user/app-prefs", { method: "PATCH", body: { home: { ambient: next } } }).catch(() => {
        // Offline or not provisioned: the device copy stands.
      });
    }
  }

  /** Advance the single control: Waves → Orbs → Off → Waves. */
  function cycle() {
    set(nextAmbient(style.value));
  }

  const on = computed(() => style.value !== "off");
  const label = computed(() => LABELS[style.value]);
  const icon = computed(() => ICONS[style.value]);
  const nextLabel = computed(() => LABELS[nextAmbient(style.value)]);

  return { style, on, label, icon, nextLabel, set, cycle };
}
