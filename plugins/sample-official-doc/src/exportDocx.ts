import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
  convertMillimetersToTwip,
} from "docx";
import type { HostContext } from "@uoffice/plugin-sdk";
import { getOfficialDocLocale, ot } from "./i18n";
import type { OfficialDocument } from "./store";

const OFFICIAL_RED = "DC2626";
const INK_BLACK = "18181B";
const MUTED_INK = "3F3F46";

/**
 * Generates a real GB/T 9704-2012 styled .docx binary using the `docx` npm package.
 * Layout: A4 (210mm x 297mm), margins top 37mm / bottom 35mm / left 28mm / right 26mm,
 * red header + red separator rule + centered title + FangSong_GB2312 body (16pt / 三号).
 */
export async function buildOfficialDocxBytes(doc: OfficialDocument): Promise<Uint8Array> {
  const children: Paragraph[] = [
    // Red Header (发文机关标志)
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: doc.header,
          bold: true,
          color: OFFICIAL_RED,
          size: 44, // 22pt
          font: {
            ascii: "SimSun",
            eastAsia: "FZXiaoBiaoSong-B05S",
            hAnsi: "SimSun",
          },
        }),
      ],
    }),
    // Document Number (发文字号) + Red Horizontal Separator Line (版头分隔线)
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 360 },
      border: {
        bottom: {
          color: OFFICIAL_RED,
          style: BorderStyle.SINGLE,
          size: 18, // ~2.25pt thick red line
          space: 8,
        },
      },
      children: [
        new TextRun({
          text: doc.docNo,
          color: MUTED_INK,
          size: 28, // 14pt
          font: {
            ascii: "FangSong_GB2312",
            eastAsia: "FangSong_GB2312",
            hAnsi: "FangSong_GB2312",
          },
        }),
      ],
    }),
    // Document Title (公文标题 — 二号小标宋 22pt)
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 320, line: 560 },
      children: [
        new TextRun({
          text: doc.title,
          bold: true,
          color: INK_BLACK,
          size: 40, // 20pt
          font: {
            ascii: "SimSun",
            eastAsia: "FZXiaoBiaoSong-B05S",
            hAnsi: "SimSun",
          },
        }),
      ],
    }),
    // Recipient (主送机关 — 三号仿宋 16pt)
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { after: 160, line: 560 },
      children: [
        new TextRun({
          text: doc.recipient,
          color: INK_BLACK,
          size: 32, // 16pt (三号)
          font: {
            ascii: "FangSong_GB2312",
            eastAsia: "FangSong_GB2312",
            hAnsi: "FangSong_GB2312",
          },
        }),
      ],
    }),
    // Body Paragraphs (正文 — 三号仿宋 16pt，首行缩进 2 字符)
    ...doc.paragraphs.map(
      (text) =>
        new Paragraph({
          alignment: AlignmentType.BOTH,
          indent: { firstLine: 640 }, // 2 chars at 16pt
          spacing: { after: 160, line: 560 },
          children: [
            new TextRun({
              text,
              color: INK_BLACK,
              size: 32,
              font: {
                ascii: "FangSong_GB2312",
                eastAsia: "FangSong_GB2312",
                hAnsi: "FangSong_GB2312",
              },
            }),
          ],
        })
    ),
    // Signer (发文机关署名)
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 480, after: 80, line: 560 },
      indent: { right: 320 },
      children: [
        new TextRun({
          text: doc.signer,
          color: INK_BLACK,
          size: 32,
          font: {
            ascii: "FangSong_GB2312",
            eastAsia: "FangSong_GB2312",
            hAnsi: "FangSong_GB2312",
          },
        }),
      ],
    }),
    // Date (成文日期)
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 80, line: 560 },
      indent: { right: 320 },
      children: [
        new TextRun({
          text: doc.date,
          color: INK_BLACK,
          size: 32,
          font: {
            ascii: "FangSong_GB2312",
            eastAsia: "FangSong_GB2312",
            hAnsi: "FangSong_GB2312",
          },
        }),
      ],
    }),
  ];

  const docxFile = new Document({
    title: doc.title,
    creator: doc.signer || "Universal Office",
    description: `${doc.type} · ${doc.docNo} (GB/T 9704-2012)`,
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertMillimetersToTwip(210),
              height: convertMillimetersToTwip(297),
            },
            margin: {
              top: convertMillimetersToTwip(37),
              bottom: convertMillimetersToTwip(35),
              left: convertMillimetersToTwip(28),
              right: convertMillimetersToTwip(26),
            },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(docxFile);
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

function triggerBrowserDownload(filename: string, bytes: Uint8Array): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportOfficialDocumentToDocx(
  ctx: HostContext,
  doc: OfficialDocument
): Promise<{ exported: boolean; filename: string }> {
  const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
  const safeName = (doc.title || doc.docNo || ot("export.defaultFilename", undefined, locale))
    .replace(/[\\/:*?"<>|]/g, "_")
    .slice(0, 64);
  const filename = `${safeName}.docx`;

  const bytes = await buildOfficialDocxBytes(doc);

  try {
    const handle = await ctx.files.saveFileAs({
      defaultName: filename,
      data: bytes,
    });
    if (handle) {
      ctx.ui.toast(ot("toast.exportSaved", { name: handle.name }, locale), "success");
      return { exported: true, filename: handle.name };
    }
    // User cancelled save dialog
    return { exported: false, filename };
  } catch {
    // Fallback to direct browser download when running in web preview mode
    triggerBrowserDownload(filename, bytes);
    ctx.ui.toast(ot("toast.exportDownloaded", { name: filename }, locale), "success");
    return { exported: true, filename };
  }
}
