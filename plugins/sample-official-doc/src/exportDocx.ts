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
    urgency = "",
    disclosure = "",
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
    if (urgency.trim()) {
      // GB/T 9704-2012: Top-left 3号黑体 urgency marking (特急 / 加急 etc.)
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: {
            before: 0,
            after: 120,
            line: BODY_LINE_SPACING,
            lineRule: LineRuleType.EXACT,
          },
          children: [
            new TextRun({
              text: urgency.trim(),
              bold: false,
              color: INK_BLACK,
              size: 32, // 3号 16pt
              font: fonts.heiti,
            }),
          ],
        })
      );
    }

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

  // Footnote (附注: 左空二字加圆括号) & Disclosure (信息公开属性)
  const fnDisplay = formatFootnoteDisplay(footnote);
  if (fnDisplay) {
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
            text: fnDisplay,
            color: INK_BLACK,
            size: 32,
            font: fonts.fangsong,
          }),
        ],
      })
    );
  }

  const trimmedDisclosure = disclosure.trim();
  if (trimmedDisclosure && !fnDisplay.includes(trimmedDisclosure)) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        indent: { firstLine: 640 },
        spacing: {
          before: fnDisplay ? 0 : 280,
          after: 0,
          line: BODY_LINE_SPACING,
          lineRule: LineRuleType.EXACT,
        },
        children: [
          new TextRun({
            text: `（此件${trimmedDisclosure}）`,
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

function stripMarkdownLine(line: string): string {
  let out = line.replace(/\r/g, "");
  // Remove leading markdown heading / blockquote markers
  out = out.replace(/^\s*#{1,6}\s+/, "");
  out = out.replace(/^\s*>\s?/, "");
  // Convert markdown links [label](url) -> label
  out = out.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, "$1");
  // Remove inline bold/italic/strikethrough/code wrappers
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/__([^_]+)__/g, "$1");
  out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "$1");
  out = out.replace(/~~([^~]+)~~/g, "$1");
  out = out.replace(/`([^`]+)`/g, "$1");
  return out.replace(/[\t ]+$/g, "");
}

function formatFootnoteDisplay(footnote: string): string {
  const cleanFn = footnote
    .trim()
    .replace(/^[（(]+/, "")
    .replace(/[）)]+$/, "")
    .trim();
  return cleanFn ? `（${cleanFn}）` : "";
}

/**
 * Builds clean, zero-Markdown, OA-ready official plain text.
 */
export function buildCleanOfficialPlainText(draft: OfficialDraft): string {
  const preset = resolveEffectiveLayoutPreset(draft.kind, draft.meta);
  const showRedHeader = preset !== "plain";
  const isMinutes = preset === "minutes";
  const isUpward = preset === "upward";
  const {
    header = "",
    docNo = "",
    issuer = "",
    recipient = "",
    signer = "",
    date = "",
    footnote = "",
    cc = "",
    printInfo = "",
    urgency = "",
    disclosure = "",
  } = draft.meta;

  const blocks: string[] = [];

  if (showRedHeader) {
    const headParts: string[] = [];
    if (urgency.trim()) headParts.push(urgency.trim());
    if (header.trim()) {
      headParts.push(
        header
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .join("\n")
      );
    }
    if (isUpward && issuer.trim()) {
      const docPart = docNo.trim();
      headParts.push(
        docPart ? `${docPart}　签发人：${issuer.trim()}` : `签发人：${issuer.trim()}`
      );
    } else if (docNo.trim()) {
      headParts.push(docNo.trim());
    }
    if (headParts.length > 0) {
      blocks.push(headParts.join("\n"));
    }
  } else if (docNo.trim()) {
    blocks.push(docNo.trim());
  }

  if (draft.title.trim()) {
    const cleanTitle = draft.title
      .trim()
      .split(/\r?\n/)
      .map((l) => stripMarkdownLine(l).trim())
      .filter(Boolean)
      .join("\n");
    if (cleanTitle) blocks.push(cleanTitle);
  }

  const bodyLines: string[] = [];
  if (!isMinutes && recipient.trim()) {
    bodyLines.push(recipient.trim());
  }

  const rawLines = draft.text.replace(/\r\n?/g, "\n").split("\n");
  for (const rawLine of rawLines) {
    if (!rawLine.trim()) {
      if (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] !== "") {
        bodyLines.push("");
      }
      continue;
    }
    const parsedCells = parsePipeTableRow(rawLine);
    if (parsedCells) {
      if (isMarkdownTableSeparator(parsedCells)) continue;
      bodyLines.push(parsedCells.map((c) => stripMarkdownLine(c)).join("\t"));
      continue;
    }
    const leadingFullIndent = /^(\u3000+)/.exec(rawLine)?.[1] ?? "";
    const stripped = stripMarkdownLine(rawLine.replace(/^[\u3000\t ]+/, "")).trim();
    if (!stripped) continue;
    bodyLines.push(`${leadingFullIndent}${stripped}`);
  }

  while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] === "") {
    bodyLines.pop();
  }
  if (bodyLines.length > 0) {
    blocks.push(bodyLines.join("\n"));
  }

  if (!isMinutes && (signer.trim() || date.trim())) {
    const signLines: string[] = [];
    if (signer.trim()) signLines.push(signer.trim());
    if (date.trim()) signLines.push(date.trim());
    blocks.push(signLines.join("\n"));
  }

  const fnParts: string[] = [];
  const fnDisplay = formatFootnoteDisplay(footnote);
  if (fnDisplay) fnParts.push(fnDisplay);
  if (disclosure.trim() && !fnDisplay.includes(disclosure.trim())) {
    fnParts.push(`（此件${disclosure.trim()}）`);
  }
  if (fnParts.length > 0) {
    blocks.push(fnParts.join("\n"));
  }

  const colophonLines: string[] = [];
  if (cc.trim()) {
    const cleanCc = cc
      .trim()
      .replace(/^抄送[：:]\s*/, "")
      .replace(/[。．]+$/, "");
    if (cleanCc) colophonLines.push(`抄送：${cleanCc}。`);
  }
  if (printInfo.trim()) {
    colophonLines.push(printInfo.trim());
  }
  if (colophonLines.length > 0) {
    blocks.push(colophonLines.join("\n"));
  }

  return blocks.join("\n\n").trim();
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }

  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function copyOfficialDocPlainText(
  ctx: HostContext,
  draft: OfficialDraft
): Promise<boolean> {
  const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
  const plainText = buildCleanOfficialPlainText(draft);
  if (!plainText) {
    ctx.ui.toast(ot("error.emptyContent", undefined, locale), "warning");
    return false;
  }
  const ok = await copyTextToClipboard(plainText);
  if (ok) {
    ctx.ui.toast(ot("toast.copiedOa", undefined, locale), "success");
  } else {
    ctx.ui.toast(
      ot("toast.exportFailed", { message: "Clipboard unavailable" }, locale),
      "error"
    );
  }
  return ok;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildPrintableOfficialHtml(draft: OfficialDraft): string {
  const preset = resolveEffectiveLayoutPreset(draft.kind, draft.meta);
  const formatStyle = resolveOfficialFormatStyle(draft.meta);
  const showRedHeader = preset !== "plain";
  const isLetter = preset === "letter";
  const isUpward = preset === "upward";
  const isMinutes = preset === "minutes";
  const useRedStarRule = preset === "formal" && formatStyle.redStar;
  const isStandardFont = formatStyle.fontProfile === "standard";

  const {
    header = "",
    docNo = "",
    issuer = "",
    recipient = "",
    signer = "",
    date = "",
    footnote = "",
    cc = "",
    printInfo = "",
    urgency = "",
    disclosure = "",
  } = draft.meta;

  const fontXiaobiaosong = isStandardFont
    ? '"华文中宋", "STZhongsong", "方正小标宋简体", "Songti SC", "SimSun", serif'
    : '"方正小标宋简体", "FZXiaoBiaoSong-B05S", "华文中宋", "Songti SC", "SimSun", serif';
  const fontFangsong = isStandardFont
    ? '"仿宋", "FangSong", "STFangsong", "仿宋_GB2312", serif'
    : '"仿宋_GB2312", "FangSong_GB2312", "仿宋", "FangSong", "STFangsong", serif';
  const fontHeiti = '"黑体", "SimHei", "Heiti SC", "PingFang SC", sans-serif';
  const fontKaiti = isStandardFont
    ? '"楷体", "KaiTi", "STKaiti", "楷体_GB2312", serif'
    : '"楷体_GB2312", "KaiTi_GB2312", "楷体", "KaiTi", "STKaiti", serif';

  const h2Css = (() => {
    switch (formatStyle.h2Style) {
      case "kaiti-bold":
        return `font-family: ${fontKaiti}; font-weight: 700;`;
      case "fangsong-bold":
        return `font-family: ${fontFangsong}; font-weight: 700;`;
      case "fangsong":
        return `font-family: ${fontFangsong}; font-weight: 400;`;
      case "kaiti":
      default:
        return `font-family: ${fontKaiti}; font-weight: 400;`;
    }
  })();

  const h3Css =
    formatStyle.h3Style === "fangsong"
      ? `font-family: ${fontFangsong}; font-weight: 400;`
      : `font-family: ${fontFangsong}; font-weight: 700;`;

  const parts: string[] = [];

  if (showRedHeader) {
    if (urgency.trim()) {
      parts.push(`<div class="od-print-urgency">${escapeHtml(urgency.trim())}</div>`);
    }
    if (header.trim()) {
      const headerHtml = header
        .trim()
        .split(/\r?\n/)
        .map((l) => escapeHtml(l.trim()))
        .join("<br />");
      parts.push(
        `<div class="od-print-header${isLetter ? " is-letter" : ""}">${headerHtml}</div>`
      );
    }

    if (isLetter) {
      parts.push(`<div class="od-print-rule-double"></div>`);
      if (docNo.trim()) {
        parts.push(
          `<div class="od-print-docno is-letter">${escapeHtml(docNo.trim())}</div>`
        );
      }
    } else if (isUpward && issuer.trim()) {
      parts.push(
        `<div class="od-print-upward-row"><span>${escapeHtml(docNo.trim())}</span><span>签发人：<span class="od-print-issuer">${escapeHtml(issuer.trim())}</span></span></div>`
      );
    } else if (useRedStarRule) {
      if (docNo.trim()) {
        parts.push(`<div class="od-print-docno">${escapeHtml(docNo.trim())}</div>`);
      }
      parts.push(
        `<div class="od-print-star-rule"><span class="line"></span><span class="star">★</span><span class="line"></span></div>`
      );
    } else {
      parts.push(
        `<div class="od-print-docno is-ruled">${escapeHtml(docNo.trim())}</div>`
      );
    }
  } else if (docNo.trim()) {
    parts.push(`<div class="od-print-docno is-plain">${escapeHtml(docNo.trim())}</div>`);
  }

  if (draft.title.trim()) {
    const titleHtml = draft.title
      .trim()
      .split(/\r?\n/)
      .map((l) => escapeHtml(l.trim()))
      .join("<br />");
    parts.push(`<h1 class="od-print-title">${titleHtml}</h1>`);
  }

  if (!isMinutes && recipient.trim()) {
    parts.push(`<p class="od-print-recipient">${escapeHtml(recipient.trim())}</p>`);
  }

  const lines = draft.text.replace(/\r\n?/g, "\n").split("\n");
  let inAttachmentBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) {
      inAttachmentBlock = false;
      parts.push(`<p class="od-print-blank">&nbsp;</p>`);
      continue;
    }

    const firstCells = parsePipeTableRow(rawLine);
    if (firstCells) {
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
        const colCount = Math.max(2, ...tableRows.map((r) => r.length));
        const rowsHtml = tableRows
          .map((row, rowIdx) => {
            const tag = rowIdx === 0 ? "th" : "td";
            const cells = Array.from({ length: colCount }, (_, c) =>
              `<${tag}>${escapeHtml(row[c] ?? "")}</${tag}>`
            ).join("");
            return `<tr>${cells}</tr>`;
          })
          .join("");
        parts.push(`<table class="od-print-table"><tbody>${rowsHtml}</tbody></table>`);
        i = endIdx - 1;
        continue;
      }
    }

    if (ATTACH_HEADER_RE.test(rawLine)) {
      inAttachmentBlock = true;
      const cleanAttach = rawLine.replace(/^[\u3000\t ]+/, "");
      parts.push(`<p class="od-print-attach">${escapeHtml(cleanAttach)}</p>`);
      continue;
    }

    if (inAttachmentBlock && ATTACH_ITEM_RE.test(rawLine)) {
      const cleanItem = rawLine.replace(/^[\u3000\t ]+/, "");
      parts.push(`<p class="od-print-attach-item">${escapeHtml(cleanItem)}</p>`);
      continue;
    }

    inAttachmentBlock = false;
    const hasManualIndent = MANUAL_INDENT_RE.test(rawLine);
    const classified = classifyOfficialParagraph(rawLine);
    const pClass = hasManualIndent ? "od-print-p no-indent" : "od-print-p";

    if (classified.type === "h1" && classified.lead) {
      parts.push(
        `<p class="${pClass}"><span class="od-print-h1">${escapeHtml(classified.lead)}</span>${escapeHtml(classified.rest)}</p>`
      );
    } else if (classified.type === "h2" && classified.lead) {
      parts.push(
        `<p class="${pClass}"><span class="od-print-h2">${escapeHtml(classified.lead)}</span>${escapeHtml(classified.rest)}</p>`
      );
    } else if (classified.type === "h3" && classified.lead) {
      parts.push(
        `<p class="${pClass}"><span class="od-print-h3">${escapeHtml(classified.lead)}</span>${escapeHtml(classified.rest)}</p>`
      );
    } else {
      parts.push(`<p class="${pClass}">${escapeHtml(rawLine)}</p>`);
    }
  }

  if (!isMinutes && (signer.trim() || date.trim())) {
    parts.push(`<div class="od-print-signoff">`);
    if (signer.trim()) {
      parts.push(`<p class="od-print-signer">${escapeHtml(signer.trim())}</p>`);
    }
    if (date.trim()) {
      parts.push(`<p class="od-print-date">${escapeHtml(date.trim())}</p>`);
    }
    parts.push(`</div>`);
  }

  const fnDisplay = formatFootnoteDisplay(footnote);
  if (fnDisplay) {
    parts.push(`<p class="od-print-footnote">${escapeHtml(fnDisplay)}</p>`);
  }
  if (disclosure.trim() && !fnDisplay.includes(disclosure.trim())) {
    parts.push(
      `<p class="od-print-footnote">${escapeHtml(`（此件${disclosure.trim()}）`)}</p>`
    );
  }

  if (cc.trim() || (!isLetter && printInfo.trim())) {
    const colophonClass = isLetter ? "od-print-colophon is-letter" : "od-print-colophon";
    parts.push(`<div class="${colophonClass}">`);
    if (cc.trim()) {
      const cleanCc = cc
        .trim()
        .replace(/^抄送[：:]\s*/, "")
        .replace(/[。．]+$/, "");
      parts.push(`<div class="od-print-cc">抄送：${escapeHtml(cleanCc)}。</div>`);
    }
    if (!isLetter && printInfo.trim()) {
      parts.push(`<div class="od-print-info">${escapeHtml(printInfo.trim())}</div>`);
    }
    parts.push(`</div>`);
  }

  const pageTitle = draft.title.trim() || draft.meta.docNo.trim() || "标准公文";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(pageTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: ${isLetter ? "30mm" : "37mm"} 26mm 35mm 28mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #18181b;
      font-family: ${fontFangsong};
      font-size: 16pt;
      line-height: 28.95pt;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .od-print-sheet {
      width: 100%;
    }
    .od-print-urgency {
      font-family: ${fontHeiti};
      font-size: 16pt;
      line-height: 28.95pt;
      text-align: left;
      margin: 0 0 6pt;
      color: #18181b;
    }
    .od-print-header {
      font-family: ${fontXiaobiaosong};
      font-size: 32pt;
      line-height: 1.25;
      text-align: center;
      color: #dc2626;
      letter-spacing: 0.04em;
      margin: 0 0 10pt;
    }
    .od-print-header.is-letter {
      font-size: 22pt;
      margin-bottom: 6pt;
    }
    .od-print-rule-double {
      border-top: 2.25pt solid #dc2626;
      border-bottom: 0.75pt solid #dc2626;
      height: 4.5pt;
      margin: 4pt 0 8pt;
    }
    .od-print-docno {
      font-family: ${fontFangsong};
      font-size: 16pt;
      line-height: 28.95pt;
      text-align: center;
      color: #18181b;
      margin: 0 0 4pt;
    }
    .od-print-docno.is-letter {
      text-align: right;
      color: #3f3f46;
      margin-bottom: 14pt;
    }
    .od-print-docno.is-ruled {
      border-bottom: 2.25pt solid #dc2626;
      padding-bottom: 6pt;
      margin-bottom: 16pt;
    }
    .od-print-docno.is-plain {
      color: #3f3f46;
      margin-bottom: 12pt;
    }
    .od-print-upward-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding-left: 1em;
      padding-bottom: 6pt;
      margin-bottom: 16pt;
      border-bottom: 2.25pt solid #dc2626;
      font-family: ${fontFangsong};
      font-size: 16pt;
    }
    .od-print-issuer {
      font-family: ${fontKaiti};
    }
    .od-print-star-rule {
      display: flex;
      align-items: center;
      gap: 6pt;
      margin: 0 0 16pt;
    }
    .od-print-star-rule .line {
      flex: 1;
      height: 0;
      border-bottom: 2.25pt solid #dc2626;
    }
    .od-print-star-rule .star {
      color: #dc2626;
      font-size: 14pt;
      line-height: 1;
    }
    .od-print-title {
      font-family: ${fontXiaobiaosong};
      font-size: 22pt;
      font-weight: 400;
      line-height: 36pt;
      text-align: center;
      color: #18181b;
      margin: 8pt 0 16pt;
    }
    .od-print-recipient {
      margin: 0;
      text-indent: 0;
      text-align: left;
    }
    .od-print-p {
      margin: 0;
      text-indent: 2em;
      text-align: justify;
      word-break: break-word;
    }
    .od-print-p.no-indent {
      text-indent: 0;
    }
    .od-print-blank {
      margin: 0;
      height: 28.95pt;
    }
    .od-print-h1 {
      font-family: ${fontHeiti};
      font-weight: 400;
    }
    .od-print-h2 {
      ${h2Css}
    }
    .od-print-h3 {
      ${h3Css}
    }
    .od-print-attach {
      margin: 0;
      padding-left: 5em;
      text-indent: -3em;
      text-align: justify;
    }
    .od-print-attach-item {
      margin: 0;
      padding-left: 5em;
      text-indent: 0;
      text-align: justify;
    }
    .od-print-table {
      width: 100%;
      border-collapse: collapse;
      margin: 8pt 0;
      font-size: 12pt;
      line-height: 1.45;
      page-break-inside: avoid;
    }
    .od-print-table th, .od-print-table td {
      border: 0.5pt solid #3f3f46;
      padding: 4pt 6pt;
      vertical-align: middle;
    }
    .od-print-table th {
      background: #f4f4f5;
      font-weight: 700;
      text-align: center;
    }
    .od-print-signoff {
      margin-top: 28.95pt;
      padding-right: 4em;
      text-align: right;
      page-break-inside: avoid;
    }
    .od-print-signer, .od-print-date {
      margin: 0;
    }
    .od-print-footnote {
      margin: 14pt 0 0;
      text-indent: 2em;
      text-align: left;
    }
    .od-print-colophon {
      margin-top: 28.95pt;
      border-top: 1.5pt solid #18181b;
      border-bottom: 1.5pt solid #18181b;
      font-size: 14pt;
      line-height: 24pt;
      page-break-inside: avoid;
    }
    .od-print-colophon.is-letter {
      border-top: none;
      border-bottom: none;
    }
    .od-print-cc {
      padding: 4pt 1em;
    }
    .od-print-cc + .od-print-info {
      border-top: 0.5pt solid #18181b;
    }
    .od-print-info {
      padding: 4pt 1em;
    }
  </style>
</head>
<body>
  <article class="od-print-sheet">
    ${parts.join("\n    ")}
  </article>
</body>
</html>`;
}

/**
 * Renders a standalone GB/T 9704 A4 HTML page inside a hidden iframe and triggers print/PDF export.
 */
export function printOfficialDocAsPdf(
  ctx: HostContext,
  draft: OfficialDraft
): void {
  const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
  if (typeof document === "undefined" || typeof window === "undefined") {
    ctx.ui.toast(
      ot("toast.exportFailed", { message: "Print unavailable" }, locale),
      "error"
    );
    return;
  }

  try {
    const html = buildPrintableOfficialHtml(draft);
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    document.body.appendChild(iframe);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      cleanup();
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const triggerPrint = () => {
      try {
        const win = iframe.contentWindow;
        if (!win) {
          cleanup();
          return;
        }
        win.addEventListener("afterprint", cleanup, { once: true });
        win.focus();
        win.print();
        window.setTimeout(cleanup, 60_000);
      } catch {
        cleanup();
        window.print();
      }
    };

    requestAnimationFrame(() => {
      window.setTimeout(triggerPrint, 80);
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : ot("error.unknown", undefined, locale);
    ctx.ui.toast(ot("toast.exportFailed", { message }, locale), "error");
  }
}
