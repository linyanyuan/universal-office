import { type JSX, useId } from "react";

// Ink-wash landscape illustration rendered inline with zero network assets.
const RIDGES: readonly number[][] = [
  [285, 173, 157, 165, 135, 126, 141, 108, 117, 88, 96, 50, 83, 67, 91, 83, 112, 128, 110, 127, 83, 101, 93, 126],
  [249, 210, 200, 170, 166, 140, 146, 159, 154, 147, 121, 137, 116, 121, 105, 71, 81, 52, 78, 51, 37, 72, 94, 86],
  [220, 202, 168, 187, 171, 179, 154, 168, 134, 137, 126, 144, 145, 161, 151, 169, 152, 128, 135, 117, 99, 86, 100, 60],
  [235, 217, 211, 209, 193, 174, 171, 156, 161, 170, 154, 162, 181, 183, 187, 171, 157, 143, 145, 132, 124, 108, 80, 90],
];

const RIDGE_COLORS = ["#8dabc3", "#769cb4", "#5584a1", "#2c617d"] as const;

function buildRidgePath(points: readonly number[], layer: number): string {
  let path = "M0 240";
  for (let x = 0; x <= 690; x++) {
    const i = Math.min(22, Math.floor(x / 30));
    const f = x / 30 - i;
    const y = points[i] * (1 - f) + points[i + 1] * f;
    const noise =
      2.3 * Math.sin(x * 0.27 + layer) +
      1.4 * Math.cos(x * 0.53 + 2 * layer) +
      Math.sin(x * 1.79 + layer) * 1.5 +
      Math.sin(x * 7.2);
    path += ` L${x} ${(y + noise).toFixed(1)}`;
  }
  return `${path} V245Z`;
}

const RIDGE_PATHS = RIDGES.map(buildRidgePath);

export function Landscape(): JSX.Element {
  const key = `oda${useId().replace(/\W/g, "")}`;
  return (
    <svg className="od-mountains" viewBox="0 0 690 230" fill="none" aria-hidden="true">
      <defs>
        {RIDGE_COLORS.map((color, i) => (
          <linearGradient key={color} id={`${key}${i}`} x1="0" y1="0" x2="0.1" y2="1">
            <stop stopColor={color} stopOpacity={0.65 + i * 0.1} />
            <stop offset="0.7" stopColor={color} stopOpacity="0.14" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        ))}
        <linearGradient id={`${key}sun`} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#e57e55" />
          <stop offset="1" stopColor="#efb68f" />
        </linearGradient>
      </defs>
      <circle className="od-sun" fill={`url(#${key}sun)`} cx="233" cy="79" r="26" />
      {RIDGE_PATHS.map((d, i) => (
        <path key={i} d={d} fill={`url(#${key}${i})`} />
      ))}
      <g className="od-birds" stroke="#34566d" strokeLinecap="round" strokeWidth="1.6">
        <path d="M99 95q7 -2 11 3q1 -6 10 -9M135 82q5 -1 8 2q2 -4 6 -6M150 106q6 -2 9 3q1 -5 8 -7M76 110q3 -1 7 2q1 -4 5 -5" />
      </g>
    </svg>
  );
}
