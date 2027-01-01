#!/usr/bin/env bash
# Build script for UnionTech UOS / Kylin Linux (legacy compat shell or native Tauri 2 .deb).
#
# Usage:
#   bash scripts/build-uos-compat.sh [options]
#
# Options:
#   --arch amd64|arm64|loong64    Target architecture (default: auto-detected)
#   --target <rust-target>        Explicit Rust target triple (e.g. x86_64-unknown-linux-musl)
#   --mode compat|tauri           Build mode (default: compat)
#   --musl                        In compat mode, build static musl binary (zero GLIBC dependency; recommended for UOS 20 / Kylin V10)
#   --out-dir <dir>               Output directory (default: release/uos-compat)
#   --version <ver>               Override version (default: parsed from Cargo.toml)
#   --deb                         In compat mode, also package a zero-WebKit .deb via dpkg-deb (errors if dpkg-deb is missing)
#   --skip-frontend-build         Skip frontend build in compat mode
#   -h, --help                    Show help
#
# Note: When building compat mode without --musl or an explicit --target, compile inside
# a low-GLIBC container (e.g. Debian 10 / UOS 20, GLIBC <= 2.28) or pass --musl (recommended).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo "amd64" ;;
    aarch64|arm64) echo "arm64" ;;
    loongarch64|loong64) echo "loong64" ;;
    *)
      echo "Unsupported host architecture: $(uname -m). Please pass --arch amd64|arm64|loong64." >&2
      exit 1
      ;;
  esac
}

default_target_for_arch() {
  case "$1" in
    amd64) echo "x86_64-unknown-linux-gnu" ;;
    arm64) echo "aarch64-unknown-linux-gnu" ;;
    loong64) echo "loongarch64-unknown-linux-gnu" ;;
    *)
      echo "Invalid --arch: $1 (expected amd64, arm64, or loong64)" >&2
      exit 1
      ;;
  esac
}

default_musl_target_for_arch() {
  case "$1" in
    amd64) echo "x86_64-unknown-linux-musl" ;;
    arm64) echo "aarch64-unknown-linux-musl" ;;
    loong64) echo "loongarch64-unknown-linux-musl" ;;
    *)
      echo "Invalid --arch: $1 (expected amd64, arm64, or loong64)" >&2
      exit 1
      ;;
  esac
}

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

ARCH=""
RUST_TARGET=""
MODE="compat"
OUT_DIR="release/uos-compat"
VERSION=""
USE_MUSL="false"
BUILD_DEB="false"
SKIP_FRONTEND="false"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --arch)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --arch requires a value." >&2
        usage >&2
        exit 1
      fi
      ARCH="$2"
      shift 2
      ;;
    --target)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --target requires a value." >&2
        usage >&2
        exit 1
      fi
      RUST_TARGET="$2"
      shift 2
      ;;
    --mode)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --mode requires a value." >&2
        usage >&2
        exit 1
      fi
      MODE="$2"
      shift 2
      ;;
    --out-dir)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --out-dir requires a value." >&2
        usage >&2
        exit 1
      fi
      OUT_DIR="$2"
      shift 2
      ;;
    --version)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Error: --version requires a value." >&2
        usage >&2
        exit 1
      fi
      VERSION="$2"
      shift 2
      ;;
    --musl)
      USE_MUSL="true"
      shift
      ;;
    --deb)
      BUILD_DEB="true"
      shift
      ;;
    --skip-frontend-build)
      SKIP_FRONTEND="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [ -z "$ARCH" ]; then
  ARCH="$(detect_arch)"
fi

case "$ARCH" in
  amd64|arm64|loong64) ;;
  *)
    echo "Error: --arch must be one of amd64, arm64, loong64 (got '$ARCH')." >&2
    exit 1
    ;;
esac

case "$MODE" in
  compat|tauri) ;;
  *)
    echo "Error: --mode must be 'compat' or 'tauri' (got '$MODE')." >&2
    exit 1
    ;;
esac

if [ "$USE_MUSL" = "true" ] && [ "$MODE" != "compat" ]; then
  echo "Error: --musl is only supported with --mode compat." >&2
  exit 1
fi

if [ -z "$RUST_TARGET" ]; then
  if [ "$USE_MUSL" = "true" ]; then
    RUST_TARGET="$(default_musl_target_for_arch "$ARCH")"
  else
    RUST_TARGET="$(default_target_for_arch "$ARCH")"
  fi
fi

if [ "$MODE" = "compat" ] && [ "$BUILD_DEB" = "true" ] && ! command -v dpkg-deb >/dev/null 2>&1; then
  echo "Error: --deb was requested, but 'dpkg-deb' was not found in PATH." >&2
  exit 1
fi

cd "$REPO_ROOT"

if [ -z "$VERSION" ]; then
  VERSION="$(awk '
    /^\[workspace\.package\]/ { in_ws=1; next }
    /^\[/ { in_ws=0 }
    in_ws && /^version[[:space:]]*=/ {
      gsub(/.*=[[:space:]]*"|".*/, "", $0)
      print $0
      exit
    }
  ' Cargo.toml)"
fi

if [ -z "$VERSION" ]; then
  echo "Error: Failed to parse version from Cargo.toml. Pass --version explicitly." >&2
  exit 2
fi

case "$OUT_DIR" in
  /*) RESOLVED_OUT_DIR="$OUT_DIR" ;;
  *) RESOLVED_OUT_DIR="${REPO_ROOT}/${OUT_DIR}" ;;
esac
mkdir -p "$RESOLVED_OUT_DIR"

write_sha256() {
  local target_file="$1"
  local file_dir file_base
  file_dir="$(dirname "$target_file")"
  file_base="$(basename "$target_file")"
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$file_dir" && sha256sum "$file_base") >> "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$file_dir" && shasum -a 256 "$file_base") >> "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
  fi
}

package_compat_deb() {
  local bin_path="$1"
  local deb_name="Universal-Office_${VERSION}_linux-${ARCH}-compat.deb"
  local deb_path="${RESOLVED_OUT_DIR}/${deb_name}"
  local stage_dir="${RESOLVED_OUT_DIR}/_stage_deb_${ARCH}"

  if ! command -v dpkg-deb >/dev/null 2>&1; then
    echo "Error: --deb was requested, but 'dpkg-deb' was not found in PATH." >&2
    exit 1
  fi

  rm -rf "$stage_dir"
  mkdir -p \
    "${stage_dir}/DEBIAN" \
    "${stage_dir}/opt/universal-office-compat" \
    "${stage_dir}/usr/bin" \
    "${stage_dir}/usr/share/applications" \
    "${stage_dir}/usr/share/icons/hicolor/128x128/apps"

  cp -f "$bin_path" "${stage_dir}/opt/universal-office-compat/universal-office-compat"
  chmod 0755 "${stage_dir}/opt/universal-office-compat/universal-office-compat"
  ln -sf "/opt/universal-office-compat/universal-office-compat" "${stage_dir}/usr/bin/universal-office-compat"

  if [ -f "apps/universal-office/src-tauri/icons/128x128.png" ]; then
    cp -f "apps/universal-office/src-tauri/icons/128x128.png" \
      "${stage_dir}/usr/share/icons/hicolor/128x128/apps/universal-office-compat.png"
  fi

  cat > "${stage_dir}/usr/share/applications/universal-office-compat.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Universal Office (Compat)
Name[zh_CN]=万能办公（兼容版）
Comment=Local-first modular office suite for legacy UOS/Kylin Linux
Comment[zh_CN]=适用于低版本统信 UOS / 银河麒麟的轻量化单机办公套件
Exec=/opt/universal-office-compat/universal-office-compat
Icon=universal-office-compat
Terminal=false
Categories=Office;Utility;
StartupNotify=true
EOF

  cat > "${stage_dir}/DEBIAN/control" <<EOF
Package: universal-office-compat
Version: ${VERSION}
Section: utils
Priority: optional
Architecture: ${ARCH}
Maintainer: Universal Office <noreply@universal-office.local>
Depends: xdg-utils
Recommends: uos-browser | chromium | chromium-browser | firefox
Description: Universal Office legacy Linux/UOS compatibility shell
 Zero-WebKitGTK single-binary compatibility wrapper for Universal Office.
 Uses the system Chromium/UOS browser in standalone --app window mode.
EOF

  cat > "${stage_dir}/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
chmod 0755 /opt/universal-office-compat/universal-office-compat || true
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF
  chmod 0755 "${stage_dir}/DEBIAN/postinst"

  dpkg-deb --build --root-owner-group "$stage_dir" "$deb_path"
  rm -rf "$stage_dir"
  echo "Packaged zero-WebKit .deb -> ${deb_path}"
  write_sha256 "$deb_path"
}

check_glibc_compatibility() {
  local bin_path="$1"
  if ! command -v readelf >/dev/null 2>&1; then
    echo "Note: 'readelf' not found; skipping automatic GLIBC version check." >&2
    return 0
  fi

  local glibc_versions max_ver
  glibc_versions="$(readelf -V "$bin_path" 2>/dev/null | grep -oE 'GLIBC_[0-9]+\.[0-9]+(\.[0-9]+)?' | sed 's/^GLIBC_//' | sort -u || true)"
  if [ -z "$glibc_versions" ]; then
    echo "[GLIBC Check] PASS: zero GLIBC version dependencies (static binary — compatible with UOS 20 / Kylin V10)."
    return 0
  fi

  max_ver="$(printf '%s\n' "$glibc_versions" | awk -F. '
    {
      maj = $1 + 0; min = ($2 == "" ? 0 : $2 + 0); pat = ($3 == "" ? 0 : $3 + 0)
      if (!seen || maj > bm || (maj == bm && min > bn) || (maj == bm && min == bn && pat > bp)) {
        seen = 1; bm = maj; bn = min; bp = pat; best = $0
      }
    }
    END { if (seen) print best }
  ')"

  echo "[GLIBC Check] Detected dynamic GLIBC symbol versions (highest: GLIBC_${max_ver})."
  if awk -v v="$max_ver" 'BEGIN {
    n = split(v, a, ".")
    maj = a[1] + 0
    min = (n >= 2 ? a[2] + 0 : 0)
    pat = (n >= 3 ? a[3] + 0 : 0)
    exit !(maj > 2 || (maj == 2 && min > 28) || (maj == 2 && min == 28 && pat > 0))
  }'; then
    echo "========================================================================" >&2
    echo "WARNING: Built binary links dynamically against GLIBC_${max_ver} (> GLIBC_2.28)!" >&2
    echo "         It will FAIL to run on UnionTech UOS 20 (GLIBC 2.28) or Kylin V10." >&2
    echo "         Fix: rebuild with '--musl' (install musl-tools first) for a static" >&2
    echo "         zero-GLIBC binary, or compile inside a Debian 10 / UOS 20 container." >&2
    echo "========================================================================" >&2
  fi
}

echo "=== Universal Office UOS/Kylin Build (mode=${MODE}, arch=${ARCH}, target=${RUST_TARGET}, v=${VERSION}) ==="

if [ "$MODE" = "compat" ]; then
  if [ ! -f "apps/office-compat-shell/Cargo.toml" ]; then
    echo "Error: apps/office-compat-shell/Cargo.toml not found." >&2
    exit 1
  fi

  if [ "$SKIP_FRONTEND" != "true" ]; then
    echo "[1/3] Building frontend in legacy CSS compat mode (npm run build:compat-legacy)..."
    npm run build:compat-legacy
  else
    echo "[1/3] Skipping frontend build (--skip-frontend-build)."
  fi

  case "$RUST_TARGET" in
    *-musl)
      TARGET_UNDERSCORED="${RUST_TARGET//-/_}"
      TARGET_UPPER="$(printf '%s' "$TARGET_UNDERSCORED" | tr '[:lower:]' '[:upper:]')"
      CC_VAR="CC_${TARGET_UNDERSCORED}"
      LINKER_VAR="CARGO_TARGET_${TARGET_UPPER}_LINKER"

      if [ -z "${!CC_VAR:-}" ] || [ -z "${!LINKER_VAR:-}" ]; then
        if ! command -v musl-gcc >/dev/null 2>&1; then
          echo "Error: Static musl target '${RUST_TARGET}' requires 'musl-gcc' (install musl-tools) or explicit ${CC_VAR} / ${LINKER_VAR}." >&2
          exit 1
        fi
        [ -n "${!CC_VAR:-}" ] || export "${CC_VAR}=musl-gcc"
        [ -n "${!LINKER_VAR:-}" ] || export "${LINKER_VAR}=musl-gcc"
      fi

      case "${RUSTFLAGS:-}" in
        *target-feature=+crt-static*) ;;
        "") export RUSTFLAGS="-C target-feature=+crt-static" ;;
        *) export RUSTFLAGS="${RUSTFLAGS} -C target-feature=+crt-static" ;;
      esac
      echo "[2/3] Building static musl office-compat-shell for ${RUST_TARGET} (${CC_VAR}=${!CC_VAR}, ${LINKER_VAR}=${!LINKER_VAR})..."
      ;;
    *)
      echo "Tip: For UnionTech UOS 20 (GLIBC 2.28) / Kylin V10, static '--musl' build (or building in a low-GLIBC container) is strongly recommended."
      echo "[2/3] Building office-compat-shell for ${RUST_TARGET}..."
      ;;
  esac

  cargo build -p office-compat-shell --release --target "$RUST_TARGET"

  SRC_BIN="target/${RUST_TARGET}/release/office-compat-shell"
  [ -f "$SRC_BIN" ] || SRC_BIN="target/release/office-compat-shell"
  if [ ! -f "$SRC_BIN" ]; then
    echo "Error: Built binary not found: ${SRC_BIN}" >&2
    exit 1
  fi

  OUT_BIN="${RESOLVED_OUT_DIR}/Universal-Office_${VERSION}_linux-${ARCH}-compat"
  cp -f "$SRC_BIN" "$OUT_BIN"
  chmod 0755 "$OUT_BIN"

  check_glibc_compatibility "$OUT_BIN"

  : > "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
  write_sha256 "$OUT_BIN"

  echo "[3/3] Built single-file compat binary -> ${OUT_BIN}"
  if [ "$BUILD_DEB" = "true" ]; then
    package_compat_deb "$OUT_BIN"
  else
    echo "Tip: Pass --deb to additionally wrap this binary into a zero-WebKit .deb package."
  fi

  ls -lh "${RESOLVED_OUT_DIR}"
  cat "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
else
  # Native Tauri 2 .deb build for modern UOS / Kylin (with WebKitGTK 4.1)
  if [ "$ARCH" = "loong64" ]; then
    echo "Note: LoongArch64 native Tauri 2 build requires a New World (ABI 2.0) LoongArch64 UOS/Debian host"
    echo "      with rustup target 'loongarch64-unknown-linux-gnu' and libwebkit2gtk-4.1-dev installed."
  fi

  if command -v pkg-config >/dev/null 2>&1; then
    for pkg in gtk+-3.0 webkit2gtk-4.1; do
      if ! pkg-config --exists "$pkg"; then
        echo "Error: Missing system development package '${pkg}'." >&2
        echo "Install prerequisites on modern UOS / Debian / Ubuntu:" >&2
        echo "  sudo apt-get update && sudo apt-get install -y libgtk-3-dev libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libssl-dev build-essential" >&2
        echo "If this OS lacks libwebkit2gtk-4.1, use '--mode compat' instead." >&2
        exit 1
      fi
    done
  fi

  echo "Running native Tauri 2 .deb build for ${RUST_TARGET}..."
  npm run tauri:build --workspace=@uoffice/app -- --bundles deb --target "$RUST_TARGET"

  BUNDLE_DIR="target/${RUST_TARGET}/release/bundle/deb"
  [ -d "$BUNDLE_DIR" ] || BUNDLE_DIR="target/release/bundle/deb"

  : > "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
  found=0
  while IFS= read -r deb_file; do
    base="$(basename "$deb_file")"
    safe_base="${base// /-}"
    dest="${RESOLVED_OUT_DIR}/${safe_base}"
    cp -f "$deb_file" "$dest"
    write_sha256 "$dest"
    found=1
  done < <(find "$BUNDLE_DIR" -maxdepth 1 -type f -name "*.deb" | sort)

  if [ "$found" -eq 0 ]; then
    echo "Error: No .deb artifacts found under ${BUNDLE_DIR}" >&2
    exit 1
  fi

  ls -lh "${RESOLVED_OUT_DIR}"
  cat "${RESOLVED_OUT_DIR}/SHA256SUMS.txt"
fi
