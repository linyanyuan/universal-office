import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  TabStopType,
  TextRun,
  convertMillimetersToTwip,
} from "docx";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  classifyOfficialParagraph,
  resolveEffectiveLayoutPreset,
} from "./formatEngine";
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

const KAITI_FONT = {
  ascii: "KaiTi_GB2312",
  eastAsia: "KaiTi_GB2312",
  hAnsi: "KaiTi_GB2312",
};

const SONGTI_FONT = {
  ascii: "SimSun",
  eastAsia: "SimSun",
  hAnsi: "SimSun",
};

const MANUAL_INDENT_RE = /^(?:\u3000|\t| {2,})/;

function buildPageNumberFooter(): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({
            text: "— ",
            color: MUTED_INK,
            size: 28, // 4号 14pt
            font: SONGTI_FONT,
          }),
          new TextRun({
            children: [PageNumber.CURRENT],
            color: MUTED_INK,
            size: 28,
            font: SONGTI_FONT,
          }),
          new TextRun({
            text: " —",
            color: MUTED_INK,
            size: 28,
            font: SONGTI_FONT,
          }),
        ],
      }),
    ],
  });
}

/**
 * Generates a GB/T 9704-2012 styled .docx binary supporting all 5 layout presets:
 * - formal: 37mm top margin, red banner, centered docNo, single red rule
 * - upward: red banner, docNo (left +1 char) + issuer (right, KaiTi name) on same line
 * - letter: 30mm top margin, red banner, thick-thin double red rule, docNo right below rule, no page 1 number
 * - minutes: red minutes banner, centered issue no., single red rule, no recipient/seal
 * - plain: clean A4 without red header
 */
export async function buildOfficialDocxBytes(
  draft: OfficialDraft
): Promise<Uint8Array> {
  const children: Paragraph[] = [];
  const {
    header,
    docNo,
    issuer = "",
    recipient,
    signer,
    date,
    footnote = "",
    cc = "",
    printInfo = "",
  } = draft.meta;

  const preset = resolveEffectiveLayoutPreset(draft.kind, draft.meta);
  const showRedHeader = preset !== "plain";
  const isLetter = preset === "letter";
  const isUpward = preset === "upward";
  const isMinutes = preset === "minutes";

  if (showRedHeader) {
    if (header.trim()) {
      const headerLines = header.trim().split(/\r?\n/);
      headerLines.forEach((hLine, idx) => {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: {
              before: 0,
              after: idx === headerLines.length - 1 ? (isLetter ? 80 : 160) : 40,
            },
            children: [
              new TextRun({
                text: hLine.trim(),
                bold: true,
                color: OFFICIAL_RED,
                size: isLetter ? 44 : 52, // 22pt for letter, 26pt for formal red banner
                font: XIAOBIAOSONG_FONT,
              }),
            ],
          })
        );
      });
    }

    if (isLetter) {
      // GB/T 9704 Letter Format: Thick-Thin Double Red Rule below banner, docNo below right
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: docNo.trim() ? 120 : 320 },
          border: {
            bottom: {
              color: OFFICIAL_RED,
              style: BorderStyle.THICK_THIN_MEDIUM_GAP,
              size: 18,
              space: 6,
            },
          },
          children: [],
        })
      );
      if (docNo.trim()) {
        children.push(
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 0, after: 280, line: 560, lineRule: LineRuleType.EXACT },
            children: [
              new TextRun({
                text: docNo.trim(),
                color: MUTED_INK,
                size: 32, // 3号 16pt
                font: FANGSONG_FONT,
              }),
            ],
          })
        );
      }
    } else if (isUpward && issuer.trim()) {
      // GB/T 9704 Upward Format: docNo left-indented 1 char + 签发人 right-aligned on same line
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { left: 320 },
          tabStops: [{ type: TabStopType.RIGHT, position: convertMillimetersToTwip(156) }],
          spacing: { before: 40, after: 320, line: 560, lineRule: LineRuleType.EXACT },
          border: {
            bottom: {
              color: OFFICIAL_RED,
              style: BorderStyle.SINGLE,
              size: 18,
              space: 8,
            },
          },
          children: [
            new TextRun({
              text: docNo.trim() || " ",
              color: INK_BLACK,
              size: 32,
              font: FANGSONG_FONT,
            }),
            new TextRun({
              text: "\t签发人：",
              color: INK_BLACK,
              size: 32,
              font: FANGSONG_FONT,
            }),
            new TextRun({
              text: issuer.trim(),
              color: INK_BLACK,
              size: 32,
              font: KAITI_FONT,
            }),
          ],
        })
      );
    } else {
      // Formal / Minutes red rule with centered docNo (or issue number)
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 40, after: 340, line: 560, lineRule: LineRuleType.EXACT },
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
                  color: INK_BLACK,
                  size: 32, // 3号 16pt
                  font: FANGSONG_FONT,
                }),
              ]
            : [],
        })
      );
    }
  } else if (docNo.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240, line: 560, lineRule: LineRuleType.EXACT },
        children: [
          new TextRun({
            text: docNo.trim(),
            color: MUTED_INK,
            size: 32,
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  // Title (二号 22pt 方正小标宋简体, 固定 36pt 行距)
  if (draft.title.trim()) {
    const titleLines = draft.title.trim().split(/\r?\n/);
    titleLines.forEach((tLine, idx) => {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {
            before: idx === 0 && showRedHeader ? 120 : 0,
            after: idx === titleLines.length - 1 ? 320 : 0,
            line: 720,
            lineRule: LineRuleType.EXACT,
          },
          children: [
            new TextRun({
              text: tLine.trim(),
              bold: false,
              color: INK_BLACK,
              size: 44, // 二号 22pt
              font: XIAOBIAOSONG_FONT,
            }),
          ],
        })
      );
    });
  }

  // Primary Recipient (三号仿宋顶格; omitted for Minutes unless explicitly filled)
  if (!isMinutes && recipient.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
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

  // Body paragraphs with GB/T 9704 heading levels (一、黑体 / （一）楷体 / 1.仿宋加粗)
  const lines = draft.text.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of lines) {
    if (!rawLine.trim()) {
      // Preserve intentional single blank line (e.g. before 附件：)
      if (children.length > 0) {
        children.push(
          new Paragraph({
            spacing: { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
            children: [],
          })
        );
      }
      continue;
    }

    const hasManualIndent = MANUAL_INDENT_RE.test(rawLine);
    const classified = classifyOfficialParagraph(rawLine);

    let runs: TextRun[];
    if (classified.type === "h1" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: false,
          color: INK_BLACK,
          size: 32,
          font: HEITI_FONT,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: FANGSONG_FONT,
              }),
            ]
          : []),
      ];
    } else if (classified.type === "h2" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: false,
          color: INK_BLACK,
          size: 32,
          font: KAITI_FONT,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: FANGSONG_FONT,
              }),
            ]
          : []),
      ];
    } else if (classified.type === "h3" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: true,
          color: INK_BLACK,
          size: 32,
          font: FANGSONG_FONT,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: FANGSONG_FONT,
              }),
            ]
          : []),
      ];
    } else {
      runs = [
        new TextRun({
          text: rawLine,
          bold: false,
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
        spacing: { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
        children: runs,
      })
    );
  }

  // Signer & Date (omitted for Minutes unless explicitly filled)
  if (!isMinutes && signer.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 560, after: 0, line: 560, lineRule: LineRuleType.EXACT },
        indent: { right: 640 },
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

  if (!isMinutes && date.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: {
          before: signer.trim() ? 0 : 560,
          after: 0,
          line: 560,
          lineRule: LineRuleType.EXACT,
        },
        indent: { right: 640 },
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

  // Footnote (附注: 左空二字加圆括号)
  if (footnote.trim()) {
    const cleanFn = footnote
      .trim()
      .replace(/^[（(]+/, "")
      .replace(/[）)]+$/, "")
      .trim();
    const fnText = cleanFn ? `（${cleanFn}）` : footnote.trim();
    children.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        indent: { firstLine: 640 },
        spacing: { before: 280, after: 0, line: 560, lineRule: LineRuleType.EXACT },
        children: [
          new TextRun({
            text: fnText,
            color: INK_BLACK,
            size: 32,
            font: FANGSONG_FONT,
          }),
        ],
      })
    );
  }

  // Colophon (版记: 抄送 + 印发机关和日期; Letter format omits borders & printInfo)
  if (cc.trim() || (!isLetter && printInfo.trim())) {
    if (cc.trim()) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { left: 280, right: 280 },
          spacing: { before: 560, after: 0, line: 480, lineRule: LineRuleType.EXACT },
          border: isLetter
            ? undefined
            : {
                top: { color: INK_BLACK, style: BorderStyle.SINGLE, size: 12, space: 6 },
                bottom: {
                  color: INK_BLACK,
                  style: BorderStyle.SINGLE,
                  size: printInfo.trim() ? 4 : 12,
                  space: 6,
                },
              },
          children: [
            new TextRun({
              text: `抄送：${cc
                .trim()
                .replace(/^抄送[：:]\s*/, "")
                .replace(/[。．]+$/, "")}。`,
              color: INK_BLACK,
              size: 28, // 四号 14pt
              font: FANGSONG_FONT,
            }),
          ],
        })
      );
    }

    if (!isLetter && printInfo.trim()) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { left: 280, right: 280 },
          spacing: {
            before: cc.trim() ? 40 : 560,
            after: 0,
            line: 480,
            lineRule: LineRuleType.EXACT,
          },
          border: {
            ...(cc.trim()
              ? {}
              : {
                  top: { color: INK_BLACK, style: BorderStyle.SINGLE, size: 12, space: 6 },
                }),
            bottom: { color: INK_BLACK, style: BorderStyle.SINGLE, size: 12, space: 6 },
          },
          children: [
            new TextRun({
              text: printInfo.trim(),
              color: INK_BLACK,
              size: 28,
              font: FANGSONG_FONT,
            }),
          ],
        })
      );
    }
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [] }));
  }

  const pageFooter = buildPageNumberFooter();

  const docxFile = new Document({
    title: draft.title || undefined,
    creator: signer || "Universal Office",
    description: [draft.kind, docNo, `(${preset}, GB/T 9704-2012)`]
      .filter(Boolean)
      .join(" · "),
    sections: [
      {
        properties: {
          titlePage: isLetter, // Letter format hides page number on page 1
          page: {
            size: {
              width: convertMillimetersToTwip(210),
              height: convertMillimetersToTwip(297),
            },
            margin: {
              top: convertMillimetersToTwip(isLetter ? 30 : 37),
              bottom: convertMillimetersToTwip(35),
              left: convertMillimetersToTwip(28),
              right: convertMillimetersToTwip(26),
            },
          },
        },
        footers: {
          default: pageFooter,
          ...(isLetter ? { first: new Footer({ children: [] }) } : {}),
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
