const OPTIMIZE_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
const MAX_DIMENSION_PX = 1600;
const WEBP_QUALITY = 0.84;
const JPEG_QUALITY = 0.86;

export interface OptimizedImageResult {
  dataUrl: string;
  optimized: boolean;
  originalBytes: number;
  finalBytes: number;
  beforeLabel: string;
  afterLabel: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read image as data URL"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  let padding = 0;
  if (base64.endsWith("==")) padding = 2;
  else if (base64.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function shouldSkipOptimization(file: File): boolean {
  if (file.size <= OPTIMIZE_THRESHOLD_BYTES) return true;
  const mime = (file.type || "").toLowerCase();
  if (mime === "image/gif" || mime === "image/svg+xml") return true;
  if (!mime && /\.(gif|svg)$/i.test(file.name)) return true;
  return false;
}

export async function readAndOptimizeImageFile(
  file: File
): Promise<OptimizedImageResult> {
  const originalBytes = file.size;
  const originalDataUrl = await readFileAsDataUrl(file);
  const beforeLabel = formatBytes(originalBytes);

  if (shouldSkipOptimization(file) || typeof document === "undefined") {
    return {
      dataUrl: originalDataUrl,
      optimized: false,
      originalBytes,
      finalBytes: originalBytes,
      beforeLabel,
      afterLabel: beforeLabel,
    };
  }

  try {
    const img = await loadImageElement(originalDataUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW <= 0 || srcH <= 0) {
      return {
        dataUrl: originalDataUrl,
        optimized: false,
        originalBytes,
        finalBytes: originalBytes,
        beforeLabel,
        afterLabel: beforeLabel,
      };
    }

    const maxSide = Math.max(srcW, srcH);
    const scale = maxSide > MAX_DIMENSION_PX ? MAX_DIMENSION_PX / maxSide : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return {
        dataUrl: originalDataUrl,
        optimized: false,
        originalBytes,
        finalBytes: originalBytes,
        beforeLabel,
        afterLabel: beforeLabel,
      };
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);

    let compressedDataUrl = canvas.toDataURL("image/webp", WEBP_QUALITY);
    if (!compressedDataUrl.startsWith("data:image/webp")) {
      // Fall back to JPEG with white canvas backing so transparent pixels do not turn black
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.restore();
      compressedDataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    }

    const compressedBytes = estimateDataUrlBytes(compressedDataUrl);
    if (compressedBytes > 0 && compressedBytes < originalBytes) {
      return {
        dataUrl: compressedDataUrl,
        optimized: true,
        originalBytes,
        finalBytes: compressedBytes,
        beforeLabel,
        afterLabel: formatBytes(compressedBytes),
      };
    }
  } catch {
    // Fall back to original image if canvas decoding/encoding fails
  }

  return {
    dataUrl: originalDataUrl,
    optimized: false,
    originalBytes,
    finalBytes: originalBytes,
    beforeLabel,
    afterLabel: beforeLabel,
  };
}
