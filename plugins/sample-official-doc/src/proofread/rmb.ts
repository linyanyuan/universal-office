const RMB_DIGITS = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"] as const;
const RMB_INT_UNITS = ["", "拾", "佰", "仟"] as const;
const RMB_SECTION_UNITS = ["", "万", "亿", "万亿"] as const;

/**
 * 将非负数值金额转换为规范中文人民币大写金额。
 * 示例：
 * - `981` -> `"玖佰捌拾壹元整"`
 * - `1005.2` -> `"壹仟零伍元贰角"`
 * - `100.05` -> `"壹佰元零伍分"`
 */
export function numberToChineseRMB(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return "";

  const centsTotal = Math.round(amount * 100);
  if (!Number.isSafeInteger(centsTotal)) return "";

  const intPart = Math.floor(centsTotal / 100);
  const jiao = Math.floor((centsTotal % 100) / 10);
  const fen = centsTotal % 10;

  let intStr = "";
  if (intPart === 0) {
    intStr = "零";
  } else {
    let remaining = intPart;
    let sectionIndex = 0;
    let needZero = false;

    while (remaining > 0) {
      if (sectionIndex >= RMB_SECTION_UNITS.length) return "";
      const section = remaining % 10000;

      if (section > 0) {
        let sectionStr = "";
        let unitPos = 0;
        let zeroFlag = true;
        let value = section;

        while (value > 0) {
          const digit = value % 10;
          if (digit === 0) {
            if (!zeroFlag) {
              zeroFlag = true;
              sectionStr = RMB_DIGITS[0] + sectionStr;
            }
          } else {
            zeroFlag = false;
            sectionStr = RMB_DIGITS[digit] + RMB_INT_UNITS[unitPos] + sectionStr;
          }
          unitPos += 1;
          value = Math.floor(value / 10);
        }

        intStr =
          sectionStr +
          RMB_SECTION_UNITS[sectionIndex] +
          (needZero ? "零" : "") +
          intStr;
        needZero = section < 1000;
      } else {
        needZero = intStr.length > 0;
      }

      remaining = Math.floor(remaining / 10000);
      sectionIndex += 1;
    }
  }

  let decStr = "";
  if (jiao === 0 && fen === 0) {
    decStr = "整";
  } else {
    if (jiao > 0) {
      decStr += `${RMB_DIGITS[jiao]}角`;
    } else if (intPart > 0) {
      decStr += "零";
    }
    if (fen > 0) {
      decStr += `${RMB_DIGITS[fen]}分`;
    }
  }

  return `${intStr}元${decStr}`;
}
