export const THEME_STORAGE_KEY = "doxen:theme";
export const VALID_THEME_MODES = ["system", "light", "dark"];

export function normalizeThemeMode(value) {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(mode, prefersDark) {
  const normalized = normalizeThemeMode(mode);
  if (normalized === "dark") return "dark";
  if (normalized === "light") return "light";
  return prefersDark ? "dark" : "light";
}

function readStoredMode() {
  try {
    return normalizeThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

function writeStoredMode(mode) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function initTheme() {
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  let mode = readStoredMode();

  function apply(nextMode, { persist = false, notify = true } = {}) {
    mode = normalizeThemeMode(nextMode);
    if (persist) writeStoredMode(mode);
    const resolved = resolveTheme(mode, Boolean(media?.matches));
    const root = document.documentElement;
    const prevResolved = root.dataset.theme;
    root.dataset.themeMode = mode;
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;

    const switcher = document.querySelector("#theme-switcher");
    if (switcher) {
      for (const button of switcher.querySelectorAll("button[data-theme-mode]")) {
        const active = button.dataset.themeMode === mode;
        button.setAttribute("aria-pressed", String(active));
        button.classList.toggle("is-active", active);
      }
    }

    for (const host of document.querySelectorAll(".api-reference-view")) {
      host.dataset.theme = resolved;
    }

    if (notify && prevResolved !== resolved) {
      window.dispatchEvent(
        new CustomEvent("doxen:themechange", {
          detail: { mode, theme: resolved },
        }),
      );
    }
    return { mode, theme: resolved };
  }

  const switcher = document.querySelector("#theme-switcher");
  if (switcher) {
    switcher.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-theme-mode]");
      if (!button) return;
      apply(button.dataset.themeMode, { persist: true });
    });
  }

  if (media) {
    const onMediaChange = () => {
      if (mode === "system") apply("system");
    };
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onMediaChange);
    } else if (typeof media.addListener === "function") {
      media.addListener(onMediaChange);
    }
  }

  window.addEventListener("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY) {
      apply(event.newValue);
    }
  });

  apply(mode, { notify: false });
  return {
    getMode: () => mode,
    getTheme: () => document.documentElement.dataset.theme || "light",
    setMode: (nextMode) => apply(nextMode, { persist: true }),
  };
}
