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
import type { OfficialDraft } from "./types";

const OFFICIAL_RED = "DC2626";
const INK_BLACK = "18181B";
const MUTED_INK = "3F3F46";

const XIAOBIAOSONG_FONT = {
  ascii: "SimSun",
  eastAsia: "FZXiaoBiaoSong-B05S",
  hAnsi: "SimSun",
};

const FANGSONG_FONT = {
  ascii: "FangSong_GB2312",
  eastAsia: "FangSong_GB2312",
  hAnsi: "FangSong_GB2312",
};

const HEITI_FONT = {
  ascii: "SimHei",
  eastAsia: "SimHei",
  hAnsi: "SimHei",
};

const MANUAL_INDENT_RE = /^(?:\u3000|\t| {2,})/;
const LEVEL_ONE_HEADING_RE = /^(?:\u3000|\s)*[一二三四五六七八九十百]+、/;

/**
 * Generates a GB/T 9704-2012 styled .docx binary using the `docx` npm package.
 * Layout: A4 (210mm x 297mm), margins top 37mm / bottom 35mm / left 28mm / right 26mm.
 */
export async function buildOfficialDocxBytes(
  draft: OfficialDraft
): Promise<Uint8Array> {
  const children: Paragraph[] = [];
  const { redHeaderEnabled, header, docNo, recipient, signer, date } = draft.meta;

  if (redHeaderEnabled) {
    if (header.trim()) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 120 },
          children: [
            new TextRun({
              text: header.trim(),
              bold: true,
              color: OFFICIAL_RED,
              size: 44, // 22pt
              font: XIAOBIAOSONG_FONT,
            }),
          ],
        })
      );
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 360 },
        border: {
          bottom: {
            color: OFFICIAL_RED,
            style: BorderStyle.SINGLE,
            size: 18, // 2.25pt red rule
            space: 8,
          },
        },
        children: docNo.trim()
          ? [
              new TextRun({
                text: docNo.trim(),
                color: MUTED_INK,
                size: 28, // 14pt
                font: FANGSONG_FONT,
              }),
            ]
          : [],
      })
    );
  } else if (docNo.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240, line: 560 },
        children: [
          new TextRun({
            text: docNo.trim(),
            color: MUTED_INK,
            size: 28, // 14pt
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  if (draft.title.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: {
          before: redHeaderEnabled ? 120 : 0,
          after: 320,
          line: 560,
        },
        children: [
          new TextRun({
            text: draft.title.trim(),
            bold: true,
            color: INK_BLACK,
            size: 44, // 二号 22pt
            font: XIAOBIAOSONG_FONT,
          }),
        ],
      })
    );
  }

  if (recipient.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { after: 160, line: 560 },
        children: [
          new TextRun({
            text: recipient.trim(),
            color: INK_BLACK,
            size: 32, // 三号 16pt
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  const lines = draft.text.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const hasManualIndent = MANUAL_INDENT_RE.test(rawLine);
    const isLevelOneHeading = LEVEL_ONE_HEADING_RE.test(rawLine);

    let runs: TextRun[];
    if (isLevelOneHeading) {
      const periodIdx = rawLine.indexOf("。");
      if (periodIdx !== -1 && periodIdx < rawLine.length - 1) {
        // GB/T 9704: inline level-1 heading is 3pt Heiti up to the first period; following body text is FangSong
        runs = [
          new TextRun({
            text: rawLine.slice(0, periodIdx + 1),
            bold: true,
            color: INK_BLACK,
            size: 32,
            font: HEITI_FONT,
          }),
          new TextRun({
            text: rawLine.slice(periodIdx + 1),
            color: INK_BLACK,
            size: 32,
            font: FANGSONG_FONT,
          }),
        ];
      } else {
        runs = [
          new TextRun({
            text: rawLine,
            bold: true,
            color: INK_BLACK,
            size: 32,
            font: HEITI_FONT,
          }),
        ];
      }
    } else {
      runs = [
        new TextRun({
          text: rawLine,
          color: INK_BLACK,
          size: 32, // 三号 16pt
          font: FANGSONG_FONT,
        }),
      ];
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.BOTH,
        ...(hasManualIndent ? {} : { indent: { firstLine: 640 } }), // 2 chars at 16pt
        spacing: { line: 560 }, // 28pt GB/T 9704 line spacing
        children: runs,
      })
    );
  }

  if (signer.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 480, after: 80, line: 560 },
        indent: { right: 320 },
        children: [
          new TextRun({
            text: signer.trim(),
            color: INK_BLACK,
            size: 32,
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  if (date.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: {
          before: signer.trim() ? 0 : 480,
          after: 80,
          line: 560,
        },
        indent: { right: 320 },
        children: [
          new TextRun({
            text: date.trim(),
            color: INK_BLACK,
            size: 32,
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [] }));
  }

  const docxFile = new Document({
    title: draft.title || undefined,
    creator: signer || "Universal Office",
    description: [draft.kind, docNo, "(GB/T 9704-2012)"].filter(Boolean).join(" · "),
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
  draft: OfficialDraft
): Promise<{ exported: boolean; filename: string }> {
  const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
  const baseName =
    draft.title.trim() ||
    draft.meta.docNo.trim() ||
    ot("export.defaultFilename", undefined, locale);
  const safeName = baseName.replace(/[\\/:*?"<>|]/g, "_").slice(0, 64);
  const filename = `${safeName}.docx`;

  const bytes = await buildOfficialDocxBytes(draft);

  try {
    const handle = await ctx.files.saveFileAs({
      defaultName: filename,
      data: bytes,
    });
    if (handle) {
      ctx.ui.toast(
        ot("toast.exportSaved", { name: handle.name }, locale),
        "success"
      );
      return { exported: true, filename: handle.name };
    }
    return { exported: false, filename };
  } catch {
    triggerBrowserDownload(filename, bytes);
    ctx.ui.toast(
      ot("toast.exportDownloaded", { name: filename }, locale),
      "success"
    );
    return { exported: true, filename };
  }
}
