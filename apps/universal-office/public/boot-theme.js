(function () {
  try {
    var themePref = null;
    var lightPalette = "paper";
    var mobileReadingFont = "sans";

    var mirrorRaw = window.localStorage.getItem("uoffice:preferences_mirror_v1");
    if (mirrorRaw) {
      var parsed = JSON.parse(mirrorRaw);
      if (parsed && typeof parsed === "object") {
        if (
          parsed.themePreference === "light" ||
          parsed.themePreference === "dark" ||
          parsed.themePreference === "system"
        ) {
          themePref = parsed.themePreference;
        }
        if (parsed.lightPalette === "eyecare" || parsed.lightPalette === "paper") {
          lightPalette = parsed.lightPalette;
        }
        if (parsed.mobileReadingFont === "sans" || parsed.mobileReadingFont === "serif") {
          mobileReadingFont = parsed.mobileReadingFont;
        }
      }
    }

    if (!themePref) {
      var legacy = window.localStorage.getItem("uoffice:theme");
      if (legacy === "light" || legacy === "dark" || legacy === "system") {
        themePref = legacy;
      }
    }
    if (!themePref) {
      themePref = "system";
    }

    var isDark =
      themePref === "dark" ||
      (themePref === "system" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);

    var bg = isDark ? "#141518" : lightPalette === "eyecare" ? "#FAF6EC" : "#FFFFFF";
    var root = document.documentElement;
    root.classList.toggle("dark", isDark);
    root.setAttribute("data-uo-light-palette", lightPalette);
    root.setAttribute("data-uo-mobile-font", mobileReadingFont);
    root.style.backgroundColor = bg;
  } catch (_err) {
    // Keep default background from inline style
  }
})();
