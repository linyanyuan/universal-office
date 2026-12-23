import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  TabStopType,
  Table,
  TableBorders,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  convertMillimetersToTwip,
} from "docx";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  classifyOfficialParagraph,
  resolveEffectiveLayoutPreset,
} from "./formatEngine";
import { getOfficialDocLocale, ot } from "./i18n";
import {
  resolveOfficialFormatStyle,
  type OfficialDraft,
  type OfficialFontProfile,
  type OfficialH2Style,
  type OfficialH3Style,
} from "./types";

const OFFICIAL_RED = "DC2626";
const INK_BLACK = "18181B";
const MUTED_INK = "3F3F46";
const TABLE_HEADER_SHADING = "F4F4F5";

/** GB/T 9704-2012: 22 lines/page on 225mm printable height ≈ 28.95pt = 579 twips */
const BODY_LINE_SPACING = 579;
/** Printable content width on A4 (210mm - 28mm left - 26mm right = 156mm) */
const PRINTABLE_WIDTH_TWIP = convertMillimetersToTwip(156);

interface FontFamilySpec {
  ascii: string;
  eastAsia: string;
  hAnsi: string;
}

interface OfficialFontSet {
  xiaobiaosong: FontFamilySpec;
  fangsong: FontFamilySpec;
  heiti: FontFamilySpec;
  kaiti: FontFamilySpec;
  songti: FontFamilySpec;
}

const FOOTER_SIMSUN_FONT: FontFamilySpec = {
  ascii: "SimSun",
  eastAsia: "宋体",
  hAnsi: "SimSun",
};

function resolveFontSet(profile: OfficialFontProfile): OfficialFontSet {
  if (profile === "standard") {
    return {
      xiaobiaosong: {
        ascii: "Times New Roman",
        eastAsia: "华文中宋",
        hAnsi: "Times New Roman",
      },
      fangsong: {
        ascii: "Times New Roman",
        eastAsia: "仿宋",
        hAnsi: "Times New Roman",
      },
      heiti: {
        ascii: "Times New Roman",
        eastAsia: "黑体",
        hAnsi: "Times New Roman",
      },
      kaiti: {
        ascii: "Times New Roman",
        eastAsia: "楷体",
        hAnsi: "Times New Roman",
      },
      songti: {
        ascii: "Times New Roman",
        eastAsia: "宋体",
        hAnsi: "Times New Roman",
      },
    };
  }
  return {
    xiaobiaosong: {
      ascii: "Times New Roman",
      eastAsia: "方正小标宋简体",
      hAnsi: "Times New Roman",
    },
    fangsong: {
      ascii: "Times New Roman",
      eastAsia: "仿宋_GB2312",
      hAnsi: "Times New Roman",
    },
    heiti: {
      ascii: "Times New Roman",
      eastAsia: "黑体",
      hAnsi: "Times New Roman",
    },
    kaiti: {
      ascii: "Times New Roman",
      eastAsia: "楷体_GB2312",
      hAnsi: "Times New Roman",
    },
    songti: {
      ascii: "Times New Roman",
      eastAsia: "宋体",
      hAnsi: "Times New Roman",
    },
  };
}

const MANUAL_INDENT_RE = /^(?:\u3000|\t| {2,})/;
const ATTACH_HEADER_RE = /^\u3000{0,2}附件[：:]/;
const ATTACH_ITEM_RE = /^\u3000{0,2}\d+[.．]/;
const H4_FALLBACK_RE = /^\u3000{0,2}（\d+）/;
const WINDOWS_RESERVED_NAME_RE =
  /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

const NO_BORDER_SIDE = {
  style: BorderStyle.NONE,
  size: 0,
  color: "auto",
} as const;

const ZERO_CELL_MARGINS = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
} as const;

/**
 * Sanitizes an export filename stem cleanly across Windows/macOS/Linux:
 * merges multi-line CJK titles seamlessly without ugly underscores,
 * replaces illegal filename chars, trims trailing dots, guards Windows reserved
 * device names, and caps safely at <= 60 Unicode code points.
 */
export function sanitizeExportFilename(raw: string, fallback: string): string {
  const cleanOnce = (input: string): string => {
    let s = input.replace(/[\u200B-\u200D\uFEFF]/g, "");
    // Merge line breaks adjacent to CJK characters cleanly without inserting spaces or underscores
    s = s.replace(/([\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF])[\r\n]+/g, "$1");
    s = s.replace(/[\r\n]+(?=[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF])/g, "");
    // Collapse remaining line breaks, tabs, and ASCII control chars to a single space
    s = s.replace(/[\r\n\t\x00-\x1F\x7F]+/g, " ");
    // Replace Windows-illegal path/filename characters
    s = s.replace(/[\\/:*?"<>|]/g, "_");
    // Normalize whitespace & strip leading/trailing spaces and trailing dots
    s = s.replace(/\s+/g, " ").trim().replace(/\.+$/g, "").trim();
    // Safe Unicode code-point slicing (<= 60 code points)
    s = Array.from(s)
      .slice(0, 60)
      .join("")
      .trim()
      .replace(/\.+$/g, "")
      .trim();
    if (s && WINDOWS_RESERVED_NAME_RE.test(s)) {
      s = `_${s}`;
    }
    return s;
  };

  const sanitized = cleanOnce(raw);
  if (sanitized) return sanitized;
  const safeFallback = cleanOnce(fallback);
  return safeFallback || "untitled";
}

function isTauriDesktopRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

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
            font: FOOTER_SIMSUN_FONT,
          }),
          new TextRun({
            children: [PageNumber.CURRENT],
            color: MUTED_INK,
            size: 28,
            font: FOOTER_SIMSUN_FONT,
          }),
          new TextRun({
            text: " —",
            color: MUTED_INK,
            size: 28,
            font: FOOTER_SIMSUN_FONT,
          }),
        ],
      }),
    ],
  });
}

function buildRedStarDividerTable(fonts: OfficialFontSet): Table {
  const sideWidth = Math.round(PRINTABLE_WIDTH_TWIP * 0.46);
  const centerWidth = PRINTABLE_WIDTH_TWIP - sideWidth * 2;

  const makeRuleCell = (widthTwip: number): TableCell =>
    new TableCell({
      width: { size: widthTwip, type: WidthType.DXA },
      verticalAlign: VerticalAlign.CENTER,
      margins: ZERO_CELL_MARGINS,
      borders: {
        top: NO_BORDER_SIDE,
        bottom: NO_BORDER_SIDE,
        left: NO_BORDER_SIDE,
        right: NO_BORDER_SIDE,
      },
      children: [
        new Paragraph({
          spacing: { before: 0, after: 0, line: 40, lineRule: LineRuleType.EXACT },
          border: {
            bottom: {
              color: OFFICIAL_RED,
              style: BorderStyle.SINGLE,
              size: 18, // 2.25pt red rule
              space: 0,
            },
          },
          children: [],
        }),
      ],
    });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    columnWidths: [sideWidth, centerWidth, sideWidth],
    borders: TableBorders.NONE,
    margins: ZERO_CELL_MARGINS,
    rows: [
      new TableRow({
        children: [
          makeRuleCell(sideWidth),
          new TableCell({
            width: { size: centerWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: ZERO_CELL_MARGINS,
            borders: {
              top: NO_BORDER_SIDE,
              bottom: NO_BORDER_SIDE,
              left: NO_BORDER_SIDE,
              right: NO_BORDER_SIDE,
            },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: {
                  before: 0,
                  after: 0,
                  line: 280,
                  lineRule: LineRuleType.EXACT,
                },
                children: [
                  new TextRun({
                    text: "★",
                    color: OFFICIAL_RED,
                    size: 28, // 14pt centered red star
                    font: fonts.songti,
                  }),
                ],
              }),
            ],
          }),
          makeRuleCell(sideWidth),
        ],
      }),
    ],
  });
}

function parsePipeTableRow(rawLine: string): string[] | null {
  if (!rawLine.includes(" | ") && !rawLine.includes("　|　")) {
    return null;
  }
  const trimmed = rawLine.trim().replace(/^\|/, "").replace(/\|$/, "").trim();
  const cells = trimmed
    .split(/[ \t\u3000]*\|[ \t\u3000]*/)
    .map((c) => c.trim());
  const nonEmptyCount = cells.filter((c) => c.length > 0).length;
  return nonEmptyCount >= 2 ? cells : null;
}

function isMarkdownTableSeparator(cells: string[]): boolean {
  return cells.every((c) => c === "" || /^:?-{2,}:?$/.test(c));
}

function buildPipeTable(rowsData: string[][], fonts: OfficialFontSet): Table {
  const colCount = Math.max(2, ...rowsData.map((r) => r.length));
  const baseColWidth = Math.floor(PRINTABLE_WIDTH_TWIP / colCount);
  const columnWidths = Array.from({ length: colCount }, (_, idx) =>
    idx === colCount - 1
      ? PRINTABLE_WIDTH_TWIP - baseColWidth * (colCount - 1)
      : baseColWidth
  );

  const cellBorder = {
    style: BorderStyle.SINGLE,
    size: 4, // 0.5pt thin border
    color: MUTED_INK,
  } as const;

  const tableRows = rowsData.map((rowCells, rowIdx) => {
    const isHeaderRow = rowIdx === 0;
    const padded = Array.from({ length: colCount }, (_, c) => rowCells[c] ?? "");
    return new TableRow({
      tableHeader: isHeaderRow,
      cantSplit: true,
      children: padded.map(
        (cellText, colIdx) =>
          new TableCell({
            width: { size: columnWidths[colIdx], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            ...(isHeaderRow
              ? {
                  shading: {
                    type: ShadingType.CLEAR,
                    color: "auto",
                    fill: TABLE_HEADER_SHADING,
                  },
                }
              : {}),
            children: [
              new Paragraph({
                alignment: isHeaderRow ? AlignmentType.CENTER : AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: 340, lineRule: LineRuleType.AUTO },
                children: [
                  new TextRun({
                    text: cellText,
                    bold: isHeaderRow,
                    color: INK_BLACK,
                    size: 24, // 小四 12pt
                    font: fonts.fangsong,
                  }),
                ],
              }),
            ],
          })
      ),
    });
  });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    columnWidths,
    borders: {
      top: cellBorder,
      bottom: cellBorder,
      left: cellBorder,
      right: cellBorder,
      insideHorizontal: cellBorder,
      insideVertical: cellBorder,
    },
    rows: tableRows,
  });
}

function resolveH2RunStyle(
  h2Style: OfficialH2Style,
  fonts: OfficialFontSet
): { font: FontFamilySpec; bold: boolean } {
  switch (h2Style) {
    case "kaiti-bold":
      return { font: fonts.kaiti, bold: true };
    case "fangsong-bold":
      return { font: fonts.fangsong, bold: true };
    case "fangsong":
      return { font: fonts.fangsong, bold: false };
    case "kaiti":
    default:
      return { font: fonts.kaiti, bold: false };
  }
}

function resolveH3RunStyle(
  h3Style: OfficialH3Style,
  fonts: OfficialFontSet
): { font: FontFamilySpec; bold: boolean } {
  return {
    font: fonts.fangsong,
    bold: h3Style !== "fangsong",
  };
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
  const children: Array<Paragraph | Table> = [];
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
  const formatStyle = resolveOfficialFormatStyle(draft.meta);
  const fonts = resolveFontSet(formatStyle.fontProfile);
  const showRedHeader = preset !== "plain";
  const isLetter = preset === "letter";
  const isUpward = preset === "upward";
  const isMinutes = preset === "minutes";
  const useRedStarRule = preset === "formal" && formatStyle.redStar;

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
                bold: false,
                color: OFFICIAL_RED,
                size: isLetter ? 44 : 64, // 22pt for letter, 32pt for formal red banner
                font: fonts.xiaobiaosong,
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
            spacing: {
              before: 0,
              after: 280,
              line: BODY_LINE_SPACING,
              lineRule: LineRuleType.EXACT,
            },
            children: [
              new TextRun({
                text: docNo.trim(),
                color: MUTED_INK,
                size: 32, // 3号 16pt
                font: fonts.fangsong,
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
          tabStops: [{ type: TabStopType.RIGHT, position: PRINTABLE_WIDTH_TWIP }],
          spacing: {
            before: 40,
            after: 320,
            line: BODY_LINE_SPACING,
            lineRule: LineRuleType.EXACT,
          },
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
              font: fonts.fangsong,
            }),
            new TextRun({
              text: "\t签发人：",
              color: INK_BLACK,
              size: 32,
              font: fonts.fangsong,
            }),
            new TextRun({
              text: issuer.trim(),
              color: INK_BLACK,
              size: 32,
              font: fonts.kaiti,
            }),
          ],
        })
      );
    } else if (useRedStarRule) {
      // Formal downward official doc: centered docNo + red rule with centered ★
      if (docNo.trim()) {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: {
              before: 40,
              after: 80,
              line: BODY_LINE_SPACING,
              lineRule: LineRuleType.EXACT,
            },
            children: [
              new TextRun({
                text: docNo.trim(),
                color: INK_BLACK,
                size: 32, // 3号 16pt
                font: fonts.fangsong,
              }),
            ],
          })
        );
      }
      children.push(buildRedStarDividerTable(fonts));
    } else {
      // Formal (without red star) / Minutes red rule with centered docNo (or issue number)
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {
            before: 40,
            after: 340,
            line: BODY_LINE_SPACING,
            lineRule: LineRuleType.EXACT,
          },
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
                  font: fonts.fangsong,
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
        spacing: {
          after: 240,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        children: [
          new TextRun({
            text: docNo.trim(),
            color: MUTED_INK,
            size: 32,
            font: fonts.fangsong,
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
            before: idx === 0 && showRedHeader ? (useRedStarRule ? 320 : 120) : 0,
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
              font: fonts.xiaobiaosong,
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
        spacing: {
          before: !draft.title.trim() && useRedStarRule ? 240 : 0,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        children: [
          new TextRun({
            text: recipient.trim(),
            color: INK_BLACK,
            size: 32, // 三号 16pt
            font: fonts.fangsong,
          }),
        ],
      })
    );
  }

  // Body paragraphs with GB/T 9704 heading levels, attachment hanging indents & pipe tables
  const h2StyleResolved = resolveH2RunStyle(formatStyle.h2Style, fonts);
  const h3StyleResolved = resolveH3RunStyle(formatStyle.h3Style, fonts);
  const lines = draft.text.replace(/\r\n?/g, "\n").split("\n");
  let inAttachmentBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) {
      inAttachmentBlock = false;
      // Preserve intentional single blank line (e.g. before 附件：)
      if (children.length > 0) {
        children.push(
          new Paragraph({
            spacing: {
              before: 0,
              after: 0,
              line: BODY_LINE_SPACING,
              lineRule: LineRuleType.EXACT,
            },
            children: [],
          })
        );
      }
      continue;
    }

    // Pipe-table block detection (consecutive rows with " | " or "　|　")
    const firstRowCells = parsePipeTableRow(rawLine);
    if (firstRowCells) {
      const tableRows: string[][] = [];
      let endIdx = i;
      while (endIdx < lines.length) {
        const parsedRow = parsePipeTableRow(lines[endIdx]);
        if (!parsedRow) break;
        if (!isMarkdownTableSeparator(parsedRow)) {
          tableRows.push(parsedRow);
        }
        endIdx++;
      }
      const isValidTable =
        tableRows.length >= 2 ||
        (tableRows.length === 1 &&
          tableRows[0].length >= 3 &&
          rawLine.includes("　|　"));
      if (isValidTable) {
        inAttachmentBlock = false;
        children.push(buildPipeTable(tableRows, fonts));
        i = endIdx - 1;
        continue;
      }
    }

    // Multi-item attachment hanging indent: "附件：" + subsequent numbered items "2.xxx"
    if (ATTACH_HEADER_RE.test(rawLine)) {
      inAttachmentBlock = true;
      const cleanAttachText = rawLine.replace(/^[\u3000\t ]+/, "");
      children.push(
        new Paragraph({
          alignment: AlignmentType.BOTH,
          indent: { left: 1600, hanging: 960 },
          spacing: {
            before: 0,
            after: 0,
            line: BODY_LINE_SPACING,
            lineRule: LineRuleType.EXACT,
          },
          children: [
            new TextRun({
              text: cleanAttachText,
              bold: false,
              color: INK_BLACK,
              size: 32,
              font: fonts.fangsong,
            }),
          ],
        })
      );
      continue;
    }

    if (inAttachmentBlock && ATTACH_ITEM_RE.test(rawLine)) {
      const cleanItemText = rawLine.replace(/^[\u3000\t ]+/, "");
      children.push(
        new Paragraph({
          alignment: AlignmentType.BOTH,
          indent: { left: 1600, hanging: 0 },
          spacing: {
            before: 0,
            after: 0,
            line: BODY_LINE_SPACING,
            lineRule: LineRuleType.EXACT,
          },
          children: [
            new TextRun({
              text: cleanItemText,
              bold: false,
              color: INK_BLACK,
              size: 32,
              font: fonts.fangsong,
            }),
          ],
        })
      );
      continue;
    }

    inAttachmentBlock = false;

    const hasManualIndent = MANUAL_INDENT_RE.test(rawLine);
    const classified = classifyOfficialParagraph(rawLine);
    const classifiedType = classified.type as string;
    const isH4 = classifiedType === "h4" || H4_FALLBACK_RE.test(rawLine);

    let runs: TextRun[];
    if (classifiedType === "h1" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: false,
          color: INK_BLACK,
          size: 32,
          font: fonts.heiti,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: fonts.fangsong,
              }),
            ]
          : []),
      ];
    } else if (classifiedType === "h2" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: h2StyleResolved.bold,
          color: INK_BLACK,
          size: 32,
          font: h2StyleResolved.font,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: fonts.fangsong,
              }),
            ]
          : []),
      ];
    } else if (classifiedType === "h3" && classified.lead) {
      runs = [
        new TextRun({
          text: classified.lead,
          bold: h3StyleResolved.bold,
          color: INK_BLACK,
          size: 32,
          font: h3StyleResolved.font,
        }),
        ...(classified.rest
          ? [
              new TextRun({
                text: classified.rest,
                bold: false,
                color: INK_BLACK,
                size: 32,
                font: fonts.fangsong,
              }),
            ]
          : []),
      ];
    } else if (isH4) {
      runs = [
        new TextRun({
          text: rawLine,
          bold: false,
          color: INK_BLACK,
          size: 32,
          font: fonts.fangsong,
        }),
      ];
    } else {
      runs = [
        new TextRun({
          text: rawLine,
          bold: false,
          color: INK_BLACK,
          size: 32, // 三号 16pt
          font: fonts.fangsong,
        }),
      ];
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.BOTH,
        ...(hasManualIndent ? {} : { indent: { firstLine: 640 } }), // 2 chars at 16pt
        spacing: {
          before: 0,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        children: runs,
      })
    );
  }

  // Signer & Date (GB/T 9704 right-empty 4 chars = 1280 twips; omitted for Minutes unless filled)
  if (!isMinutes && signer.trim()) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: {
          before: BODY_LINE_SPACING,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        indent: { right: 1280 },
        children: [
          new TextRun({
            text: signer.trim(),
            color: INK_BLACK,
            size: 32,
            font: fonts.fangsong,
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
          before: signer.trim() ? 0 : BODY_LINE_SPACING,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        indent: { right: 1280 },
        children: [
          new TextRun({
            text: date.trim(),
            color: INK_BLACK,
            size: 32,
            font: fonts.fangsong,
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
        spacing: {
          before: 280,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        children: [
          new TextRun({
            text: fnText,
            color: INK_BLACK,
            size: 32,
            font: fonts.fangsong,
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
          spacing: {
            before: BODY_LINE_SPACING,
            after: 0,
            line: 480,
            lineRule: LineRuleType.EXACT,
          },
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
              font: fonts.fangsong,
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
            before: cc.trim() ? 40 : BODY_LINE_SPACING,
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
              font: fonts.fangsong,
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
              footer: convertMillimetersToTwip(28),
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
  const defaultFilename = ot("export.defaultFilename", undefined, locale);
  const baseName =
    draft.title.trim() || draft.meta.docNo.trim() || defaultFilename;
  const safeName = sanitizeExportFilename(baseName, defaultFilename);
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
  } catch (err) {
    if (isTauriDesktopRuntime()) {
      throw err;
    }
    triggerBrowserDownload(filename, bytes);
    ctx.ui.toast(
      ot("toast.exportDownloaded", { name: filename }, locale),
      "success"
    );
    return { exported: true, filename };
  }
}
