(function () {
  function isSafeColor(raw) {
    if (typeof raw !== "string") return false;
    var s = raw.trim();
    if (s.charAt(0) === "#") {
      var hex = s.slice(1);
      return (hex.length === 3 || hex.length === 4 || hex.length === 6 || hex.length === 8) && /^[0-9a-fA-F]+$/.test(hex);
    }
    var lower = s.toLowerCase();
    var funcs = [
      ["rgb(", false],
      ["rgba(", false],
      ["hsl(", true],
      ["hsla(", true],
      ["oklch(", true],
    ];
    for (var i = 0; i < funcs.length; i += 1) {
      var prefix = funcs[i][0];
      var allowAngle = funcs[i][1];
      if (lower.indexOf(prefix) === 0 && lower.charAt(lower.length - 1) === ")") {
        var inner = lower.slice(prefix.length, -1).trim();
        if (!inner || inner.indexOf("//") !== -1 || inner.indexOf(",,") !== -1 || inner.indexOf("..") !== -1 || !/[0-9]/.test(inner)) {
          return false;
        }
        var cleaned = allowAngle
          ? inner.replace(/grad|turn|deg|rad/g, "").replace(/none/g, "0")
          : inner.replace(/none/g, "0");
        if (!/[0-9]/.test(cleaned)) return false;
        return /^[0-9.%,/\s]+$/.test(cleaned);
      }
    }
    return false;
  }

  try {
    var isOverlay =
      typeof window.location === "object" &&
      window.location.search.indexOf("uoOverlay=1") !== -1;
    var root = document.documentElement;
    if (isOverlay) {
      root.classList.add("uo-overlay-mode");
      root.style.backgroundColor = "transparent";
    }

    var themePref = null;
    var lightPalette = "paper";
    var accentColor = null;
    var mobileFontScale = "standard";
    var mobileScaleMap = { compact: 0.94, standard: 1, large: 1.08, xlarge: 1.15 };
    var parsed = null;

    var mirrorRaw = window.localStorage.getItem("uoffice:preferences_mirror_v1");
    if (mirrorRaw) {
      var maybeParsed = JSON.parse(mirrorRaw);
      if (maybeParsed && typeof maybeParsed === "object") {
        parsed = maybeParsed;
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
        if (
          parsed.accentColor === "blue" ||
          parsed.accentColor === "emerald" ||
          parsed.accentColor === "indigo" ||
          parsed.accentColor === "amber" ||
          parsed.accentColor === "slate"
        ) {
          accentColor = parsed.accentColor;
        }
        if (
          parsed.mobileFontScale === "compact" ||
          parsed.mobileFontScale === "standard" ||
          parsed.mobileFontScale === "large" ||
          parsed.mobileFontScale === "xlarge"
        ) {
          mobileFontScale = parsed.mobileFontScale;
        }
        if (parsed.locale === "en-US" || parsed.locale === "zh-CN") {
          root.lang = parsed.locale;
        } else if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
          root.lang = navigator.language.toLowerCase().indexOf("en") === 0 ? "en-US" : "zh-CN";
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
    root.classList.toggle("dark", isDark);
    root.setAttribute("data-uo-light-palette", lightPalette);
    if (accentColor) {
      root.setAttribute("data-uo-accent", accentColor);
    }
    root.removeAttribute("data-uo-mobile-font");
    root.setAttribute("data-uo-mobile-scale", mobileFontScale);
    root.style.setProperty("--uo-mobile-scale", String(mobileScaleMap[mobileFontScale] || 1));

    if (isOverlay) {
      root.style.backgroundColor = "transparent";
      return;
    }

    if (parsed && parsed.activeThemeRef && parsed.bootThemeVars) {
      var bootVars = parsed.bootThemeVars;
      var keepAccent = Boolean(parsed.keepCustomAccent);
      var modeKey = isDark ? "dark" : "light";
      var bucket = bootVars && bootVars[modeKey];
      var accentKeys = {
        "--uo-accent": 1,
        "--uo-accent-soft": 1,
        "--color-office-blue": 1,
        "--color-office-blue-soft": 1,
        "--color-light-primary": 1,
        "--color-light-primary-container": 1,
        "--color-light-secondary-container": 1,
        "--color-light-on-secondary-container": 1,
        "--color-dark-primary": 1,
        "--color-dark-primary-container": 1,
        "--color-dark-secondary-container": 1,
        "--color-dark-on-secondary-container": 1,
      };
      if (bucket && typeof bucket === "object") {
        var decls = [];
        for (var k in bucket) {
          if (!Object.prototype.hasOwnProperty.call(bucket, k)) continue;
          if (!/^--(?:uo|color)-[a-z0-9-]+$/.test(k)) continue;
          if (k.indexOf("--uo-font-") === 0 || k === "--uo-official-red") continue;
          if (keepAccent && accentKeys[k]) continue;
          var v = bucket[k];
          if (!isSafeColor(v)) continue;
          decls.push("  " + k + ": " + v.trim() + ";");
        }
        if (decls.length > 0) {
          var sel = isDark
            ? 'html:root.dark[data-uo-custom-theme="dark"]'
            : 'html:root:not(.dark)[data-uo-custom-theme="light"]';
          var st = document.createElement("style");
          st.id = "uo-boot-theme-style";
          st.textContent = sel + " {\n" + decls.join("\n") + "\n}";
          document.head.appendChild(st);
          root.setAttribute("data-uo-custom-theme", modeKey);
          var bootBg = isSafeColor(bucket["--uo-bg-app-solid"])
            ? bucket["--uo-bg-app-solid"].trim()
            : isSafeColor(bucket["--uo-bg-app"])
            ? bucket["--uo-bg-app"].trim()
            : null;
          if (bootBg) {
            bg = bootBg;
          }
        }
      }
    }

    root.style.backgroundColor = bg;
  } catch (_err) {
    // Keep default background from inline style
  }
})();
