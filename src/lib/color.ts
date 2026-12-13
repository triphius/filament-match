export type Lab = {
  l: number;
  a: number;
  b: number;
};

const D65 = { x: 0.95047, y: 1, z: 1.08883 };

/** sRGB (D65, 2°) to CIE L*a*b*. */
export function hexToLab(hex: string): Lab {
  const { r, g, b } = hexToRgb(hex);
  const red = srgbChannelToLinear(r);
  const green = srgbChannelToLinear(g);
  const blue = srgbChannelToLinear(b);
  const x = red * 0.4124564 + green * 0.3575761 + blue * 0.1804375;
  const y = red * 0.2126729 + green * 0.7151522 + blue * 0.072175;
  const z = red * 0.0193339 + green * 0.119192 + blue * 0.9503041;
  return xyzToLab(x, y, z);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = normalizeHex(hex);
  if (!normalized) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const value = Number.parseInt(normalized.slice(1), 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function normalizeHex(input: string): string | null {
  const trimmed = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{8}$/i.test(trimmed)) {
    return `#${trimmed.slice(0, 6).toUpperCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(trimmed)) {
    return `#${trimmed.toUpperCase()}`;
  }
  if (/^[0-9a-f]{3}$/i.test(trimmed)) {
    const expanded = trimmed
      .split("")
      .map((channel) => channel + channel)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }
  return null;
}

/**
 * CIEDE2000 color difference.
 * kL = kC = kH = 1, as in the CIE standard reference conditions.
 * Implementation follows Sharma, Wu, and Dalal (2005), including the
 * hue-average rules for neutral colors.
 */
export function deltaE00(lab1: Lab, lab2: Lab): number {
  const kL = 1;
  const kC = 1;
  const kH = 1;
  const { l: l1, a: a1, b: b1 } = lab1;
  const { l: l2, a: a2, b: b2 } = lab2;

  const c1 = Math.hypot(a1, b1);
  const c2 = Math.hypot(a2, b2);
  const cBar = (c1 + c2) / 2;
  const cBar7 = cBar ** 7;
  const g = 0.5 * (1 - Math.sqrt(cBar7 / (cBar7 + 25 ** 7)));
  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1p = Math.hypot(a1p, b1);
  const c2p = Math.hypot(a2p, b2);

  const h1 = positiveHue(Math.atan2(b1, a1p));
  const h2 = positiveHue(Math.atan2(b2, a2p));

  const deltaL = l2 - l1;
  const deltaC = c2p - c1p;
  let deltaHue = 0;
  if (c1p * c2p !== 0) {
    const diff = h2 - h1;
    if (Math.abs(diff) <= 180) deltaHue = diff;
    else if (diff > 180) deltaHue = diff - 360;
    else deltaHue = diff + 360;
  }
  const deltaH = 2 * Math.sqrt(c1p * c2p) * Math.sin(toRadians(deltaHue / 2));

  const lBar = (l1 + l2) / 2;
  const cBarP = (c1p + c2p) / 2;
  let hBar = h1 + h2;
  if (c1p * c2p !== 0) {
    if (Math.abs(h1 - h2) <= 180) hBar = (h1 + h2) / 2;
    else if (h1 + h2 < 360) hBar = (h1 + h2 + 360) / 2;
    else hBar = (h1 + h2 - 360) / 2;
  }

  const t =
    1 -
    0.17 * Math.cos(toRadians(hBar - 30)) +
    0.24 * Math.cos(toRadians(2 * hBar)) +
    0.32 * Math.cos(toRadians(3 * hBar + 6)) -
    0.2 * Math.cos(toRadians(4 * hBar - 63));

  const deltaTheta = 30 * Math.exp(-(((hBar - 275) / 25) ** 2));
  const cBarP7 = cBarP ** 7;
  const rc = 2 * Math.sqrt(cBarP7 / (cBarP7 + 25 ** 7));
  const sL = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
  const sC = 1 + 0.045 * cBarP;
  const sH = 1 + 0.015 * cBarP * t;
  const rT = -Math.sin(toRadians(2 * deltaTheta)) * rc;

  const lTerm = deltaL / (kL * sL);
  const cTerm = deltaC / (kC * sC);
  const hTerm = deltaH / (kH * sH);
  return Math.sqrt(lTerm ** 2 + cTerm ** 2 + hTerm ** 2 + rT * cTerm * hTerm);
}

export function hexDeltaE(hex1: string, hex2: string): number {
  const left = normalizeHex(hex1);
  const right = normalizeHex(hex2);
  if (!left || !right) return Number.POSITIVE_INFINITY;
  return deltaE00(hexToLab(left), hexToLab(right));
}

function srgbChannelToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function xyzToLab(x: number, y: number, z: number): Lab {
  const fx = pivot(x / D65.x);
  const fy = pivot(y / D65.y);
  const fz = pivot(z / D65.z);
  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function pivot(t: number): number {
  const delta = 6 / 29;
  if (t > delta ** 3) return Math.cbrt(t);
  return t / (3 * delta * delta) + 4 / 29;
}

function positiveHue(radians: number): number {
  const degrees = (radians * 180) / Math.PI;
  return degrees < 0 ? degrees + 360 : degrees;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}
