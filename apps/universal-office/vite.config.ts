import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const host = process.env.TAURI_DEV_HOST;
const compatLegacyCss = process.env.VITE_COMPAT_LEGACY_CSS === "1";

function countPattern(source: string, pattern: RegExp): number {
  const matches = source.match(pattern);
  return matches ? matches.length : 0;
}

function skipCssString(css: string, start: number): number {
  const quote = css[start];
  let i = start + 1;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return css.length;
}

function skipCssComment(css: string, start: number): number {
  const end = css.indexOf("*/", start + 2);
  return end === -1 ? css.length : end + 2;
}

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-zA-Z0-9_-]/.test(ch);
}

function trySkipUnquotedUrl(css: string, idx: number): number | null {
  if (
    idx + 3 >= css.length ||
    isIdentChar(css[idx - 1]) ||
    css.slice(idx, idx + 4).toLowerCase() !== "url("
  ) {
    return null;
  }
  let i = idx + 4;
  while (i < css.length && /\s/.test(css[i])) i += 1;
  if (i >= css.length || css[i] === '"' || css[i] === "'") {
    return null;
  }
  while (i < css.length) {
    const ch = css[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === ")") {
      return i + 1;
    }
    i += 1;
  }
  return css.length;
}

function stripCssComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = skipCssString(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i = skipCssComment(text, i);
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

type CssTopLevelItem =
  | { kind: "statement"; raw: string }
  | { kind: "block"; prelude: string; body: string; raw: string };

function parseCssTopLevel(css: string): CssTopLevelItem[] {
  const items: CssTopLevelItem[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    while (i < len) {
      if (/\s/.test(css[i])) {
        i += 1;
      } else if (css[i] === "/" && css[i + 1] === "*") {
        i = skipCssComment(css, i);
      } else {
        break;
      }
    }
    if (i >= len) break;

    const itemStart = i;
    let parenDepth = 0;
    let emitted = false;

    while (i < len) {
      const ch = css[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        i = skipCssString(css, i);
        continue;
      }
      if (ch === "/" && css[i + 1] === "*") {
        i = skipCssComment(css, i);
        continue;
      }
      if (ch === "u" || ch === "U") {
        const urlEnd = trySkipUnquotedUrl(css, i);
        if (urlEnd !== null) {
          i = urlEnd;
          continue;
        }
      }
      if (ch === "(") {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ")") {
        if (parenDepth > 0) parenDepth -= 1;
        i += 1;
        continue;
      }
      if (parenDepth === 0 && ch === ";") {
        items.push({ kind: "statement", raw: css.slice(itemStart, i + 1) });
        i += 1;
        emitted = true;
        break;
      }
      if (parenDepth === 0 && ch === "{") {
        const prelude = css.slice(itemStart, i);
        const bodyStart = i + 1;
        let j = bodyStart;
        let braceDepth = 1;
        while (j < len && braceDepth > 0) {
          const bch = css[j];
          if (bch === "\\") {
            j += 2;
            continue;
          }
          if (bch === '"' || bch === "'") {
            j = skipCssString(css, j);
            continue;
          }
          if (bch === "/" && css[j + 1] === "*") {
            j = skipCssComment(css, j);
            continue;
          }
          if (bch === "u" || bch === "U") {
            const urlEnd = trySkipUnquotedUrl(css, j);
            if (urlEnd !== null) {
              j = urlEnd;
              continue;
            }
          }
          if (bch === "{") {
            braceDepth += 1;
          } else if (bch === "}") {
            braceDepth -= 1;
            if (braceDepth === 0) break;
          }
          j += 1;
        }
        const bodyEnd = j;
        const blockEnd = j < len && css[j] === "}" ? j + 1 : len;
        items.push({
          kind: "block",
          prelude,
          body: css.slice(bodyStart, bodyEnd),
          raw: css.slice(itemStart, blockEnd),
        });
        i = blockEnd;
        emitted = true;
        break;
      }
      i += 1;
    }

    if (!emitted && itemStart < len) {
      const tail = css.slice(itemStart).trim();
      if (tail) {
        items.push({ kind: "statement", raw: tail });
      }
    }
  }

  return items;
}

/**
 * Flatten CSS Cascade Layers (`@layer`) into layer-ordered standard CSS so
 * Chromium 88-98 / Firefox 78-96 (which drop unknown `@layer` at-rules) retain
 * all Tailwind v4 styles with equivalent cascade precedence.
 */
function flattenCssLayers(css: string): string {
  const items = parseCssTopLevel(css);
  const leadingAtRules: string[] = [];
  const layerOrder: string[] = [];
  const layerBuckets = new Map<string, string[]>();
  const unlayeredParts: string[] = [];
  let anonCounter = 0;

  const ensureLayer = (name: string) => {
    if (!layerBuckets.has(name)) {
      layerOrder.push(name);
      layerBuckets.set(name, []);
    }
  };

  for (const item of items) {
    if (item.kind === "statement") {
      const clean = stripCssComments(item.raw).trim();
      const layerDecl = /^@layer(?:\s+([\s\S]*))?;$/i.exec(clean);
      if (layerDecl) {
        const namesRaw = (layerDecl[1] ?? "").trim();
        if (namesRaw) {
          for (const part of namesRaw.split(",")) {
            const name = part.trim();
            if (name) ensureLayer(name);
          }
        }
        continue;
      }
      if (/^@(?:charset|import)\b/i.test(clean)) {
        leadingAtRules.push(item.raw);
      } else {
        unlayeredParts.push(item.raw);
      }
      continue;
    }

    const cleanPrelude = stripCssComments(item.prelude).trim();
    const layerBlock = /^@layer(?:\s+([\s\S]*))?$/i.exec(cleanPrelude);
    if (layerBlock) {
      const layerName = (layerBlock[1] ?? "").trim();
      const flattenedBody = flattenCssLayers(item.body);
      const bucketKey = layerName || `__anonymous_layer_${anonCounter++}__`;
      ensureLayer(bucketKey);
      if (flattenedBody.trim()) {
        layerBuckets.get(bucketKey)!.push(flattenedBody);
      }
      continue;
    }

    if (
      /^@(?:media|supports|container|scope|starting-style|document)\b/i.test(
        cleanPrelude
      ) &&
      /@layer\b/i.test(item.body)
    ) {
      const flattenedBody = flattenCssLayers(item.body);
      unlayeredParts.push(`${item.prelude}{${flattenedBody}}`);
    } else {
      unlayeredParts.push(item.raw);
    }
  }

  const ordered: string[] = [...leadingAtRules];
  for (const name of layerOrder) {
    const chunks = layerBuckets.get(name);
    if (chunks && chunks.length > 0) {
      ordered.push(...chunks);
    }
  }
  ordered.push(...unlayeredParts);
  return ordered.join("\n");
}

const COMPOSED_TRANSFORM_DECL =
  "transform:translate(var(--tw-translate-x,0),var(--tw-translate-y,0)) rotate(var(--tw-rotate-z,0deg)) scale(var(--tw-scale-x,1),var(--tw-scale-y,1))";

function splitCssValueTokens(value: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let parenDepth = 0;
  let i = 0;
  while (i < value.length) {
    const ch = value[i];
    if (ch === '"' || ch === "'") {
      const end = skipCssString(value, i);
      current += value.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
      i += 1;
      continue;
    }
    if (parenDepth === 0 && /\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  if (current) tokens.push(current);
  return tokens;
}

function normalizeScaleToken(token: string): string {
  const pct = /^(-?\d*\.?\d+)%$/.exec(token.trim());
  if (!pct) return token;
  const num = Number(pct[1]) / 100;
  return Number.isFinite(num) ? String(num) : token;
}

/**
 * Downlevel CSS Transforms Level 2 standalone properties (`translate`, `scale`,
 * `rotate`, unsupported in Chromium < 104) and percentage `--tw-scale-*` values
 * (unsupported in `scale()` on Chromium < 118) into standard `transform: ...`.
 */
function downlevelIndividualTransforms(css: string): string {
  // 1. Convert Tailwind v4 percentage `--tw-scale-x/y/z: 95%` to unitless numbers
  let out = css.replace(
    /(--tw-scale-[xyz]\s*:\s*)(-?\d*\.?\d+)%/gi,
    (_m, prefix: string, rawNum: string) => {
      const num = Number(rawNum) / 100;
      return Number.isFinite(num) ? `${prefix}${num}` : `${prefix}${rawNum}%`;
    }
  );

  // 2. Rewrite standalone `translate:`, `scale:`, `rotate:` declarations
  out = out.replace(
    /([{;]\s*)(translate|scale|rotate)\s*:\s*([^;}]+?)(?=\s*[;}])/gi,
    (match, boundary: string, propRaw: string, valRaw: string) => {
      const prop = propRaw.toLowerCase();
      let val = valRaw.trim();
      let important = "";
      if (/\s*!important$/i.test(val)) {
        important = " !important";
        val = val.replace(/\s*!important$/i, "").trim();
      }
      const lower = val.toLowerCase();

      if (prop === "translate") {
        if (lower === "none") {
          return `${boundary}--tw-translate-x:0;--tw-translate-y:0;${COMPOSED_TRANSFORM_DECL}${important}`;
        }
        const parts = splitCssValueTokens(val);
        if (parts.length === 0) return match;
        const decls: string[] = [];
        if (!/^var\(\s*--tw-translate-x\b/i.test(parts[0])) {
          decls.push(`--tw-translate-x:${parts[0]}`);
        }
        if (parts[1] && !/^var\(\s*--tw-translate-y\b/i.test(parts[1])) {
          decls.push(`--tw-translate-y:${parts[1]}`);
        }
        decls.push(`${COMPOSED_TRANSFORM_DECL}${important}`);
        return `${boundary}${decls.join(";")}`;
      }

      if (prop === "scale") {
        if (lower === "none") {
          return `${boundary}--tw-scale-x:1;--tw-scale-y:1;${COMPOSED_TRANSFORM_DECL}${important}`;
        }
        const parts = splitCssValueTokens(val);
        if (parts.length === 0) return match;
        const sx = normalizeScaleToken(parts[0]);
        const sy = normalizeScaleToken(parts[1] ?? parts[0]);
        const decls: string[] = [];
        if (!/^var\(\s*--tw-scale-x\b/i.test(sx)) {
          decls.push(`--tw-scale-x:${sx}`);
        }
        if (!/^var\(\s*--tw-scale-y\b/i.test(sy)) {
          decls.push(`--tw-scale-y:${sy}`);
        }
        decls.push(`${COMPOSED_TRANSFORM_DECL}${important}`);
        return `${boundary}${decls.join(";")}`;
      }

      if (prop === "rotate") {
        if (lower === "none") {
          return `${boundary}--tw-rotate-z:0deg;${COMPOSED_TRANSFORM_DECL}${important}`;
        }
        const parts = splitCssValueTokens(val);
        // Standard 2D rotate: `<angle>`
        if (parts.length === 1) {
          const decls: string[] = [];
          if (!/^var\(\s*--tw-rotate-z\b/i.test(parts[0])) {
            decls.push(`--tw-rotate-z:${parts[0]}`);
          }
          decls.push(`${COMPOSED_TRANSFORM_DECL}${important}`);
          return `${boundary}${decls.join(";")}`;
        }
        return match;
      }

      return match;
    }
  );

  return out;
}

function compatLegacyCssPlugin(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: "uoffice-compat-legacy-css",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const lightningcss = require("lightningcss") as {
        transform: (options: {
          filename: string;
          code: Uint8Array;
          minify?: boolean;
          targets?: Record<string, number>;
        }) => { code: Uint8Array };
      };

      let fileCount = 0;
      let layerBefore = 0;
      let layerAfter = 0;
      let oklchBefore = 0;
      let oklchAfter = 0;
      let oklabBefore = 0;
      let oklabAfter = 0;
      let colorMixBefore = 0;
      let colorMixAfter = 0;
      let indivTransformBefore = 0;
      let indivTransformAfter = 0;

      const indivTransformRe = /[{;]\s*(?:translate|scale|rotate)\s*:/gi;

      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== "asset" || !fileName.endsWith(".css")) continue;
        const source =
          typeof output.source === "string"
            ? output.source
            : Buffer.from(output.source).toString("utf8");

        fileCount += 1;
        layerBefore += countPattern(source, /@layer\b/gi);
        oklchBefore += countPattern(source, /oklch\(/gi);
        oklabBefore += countPattern(source, /oklab\(/gi);
        colorMixBefore += countPattern(source, /color-mix\(/gi);
        indivTransformBefore += countPattern(source, indivTransformRe);

        const flattened = downlevelIndividualTransforms(flattenCssLayers(source));

        const result = lightningcss.transform({
          filename: fileName,
          code: Buffer.from(flattened, "utf8"),
          minify: true,
          targets: {
            chrome: 88 << 16,
            firefox: 78 << 16,
          },
        });

        const transformed = Buffer.from(result.code).toString("utf8");
        layerAfter += countPattern(transformed, /@layer\b/gi);
        oklchAfter += countPattern(transformed, /oklch\(/gi);
        oklabAfter += countPattern(transformed, /oklab\(/gi);
        colorMixAfter += countPattern(transformed, /color-mix\(/gi);
        indivTransformAfter += countPattern(transformed, indivTransformRe);
        output.source = transformed;
      }

      console.log(
        `[compat-legacy-css] Transformed ${fileCount} CSS asset(s) for Chrome 88+ / Firefox 78+: ` +
          `@layer ${layerBefore} -> ${layerAfter}, ` +
          `oklch ${oklchBefore} -> ${oklchAfter}, ` +
          `oklab ${oklabBefore} -> ${oklabAfter}, ` +
          `color-mix ${colorMixBefore} -> ${colorMixAfter}, ` +
          `individual-transforms ${indivTransformBefore} -> ${indivTransformAfter}`
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ...(compatLegacyCss ? [compatLegacyCssPlugin()] : []),
  ],
  ...(compatLegacyCss
    ? {
        build: {
          target: ["chrome88", "es2020"],
        },
      }
    : {}),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
