import { describe, expect, test } from "vitest";
import { deltaE00, hexDeltaE, hexToLab, normalizeHex, type Lab } from "../src/lib/color";
import { closeness } from "../src/lib/format";

function lab(l: number, a: number, b: number): Lab {
  return { l, a, b };
}

/**
 * Reference pairs from Sharma, Wu, and Dalal,
 * "The CIEDE2000 Color-Difference Formula: Implementation Notes,
 * Supplementary Test Data, and Mathematical Observations" (2005).
 * Expected ΔE00 values are the published results to four decimal places.
 */
const SHARMA_PAIRS: { lab1: Lab; lab2: Lab; de: number }[] = [
  { lab1: lab(50, 2.6772, -79.7751), lab2: lab(50, 0, -82.7485), de: 2.0425 },
  { lab1: lab(50, 3.1571, -77.2803), lab2: lab(50, 0, -82.7485), de: 2.8615 },
  { lab1: lab(50, 2.8361, -74.02), lab2: lab(50, 0, -82.7485), de: 3.4412 },
  { lab1: lab(50, -1.3802, -84.2814), lab2: lab(50, 0, -82.7485), de: 1 },
  { lab1: lab(50, -1.1848, -84.8006), lab2: lab(50, 0, -82.7485), de: 1 },
  { lab1: lab(50, -0.9009, -85.5211), lab2: lab(50, 0, -82.7485), de: 1 },
  { lab1: lab(60.2574, -34.0099, 36.2677), lab2: lab(60.4626, -34.1751, 39.4387), de: 1.2644 },
  { lab1: lab(63.0109, -31.0961, -5.8663), lab2: lab(62.8187, -29.7946, -4.0864), de: 1.263 },
  { lab1: lab(61.2901, 3.7196, -5.3901), lab2: lab(61.4292, 2.248, -4.962), de: 1.8731 },
  { lab1: lab(35.0831, -44.1164, 3.7933), lab2: lab(35.0232, -40.0716, 1.5901), de: 1.8645 },
  { lab1: lab(22.7233, 20.0904, -46.694), lab2: lab(23.0331, 14.973, -42.5619), de: 2.0373 },
  { lab1: lab(36.4612, 47.858, 18.3852), lab2: lab(36.2715, 50.5065, 21.2231), de: 1.4146 },
  { lab1: lab(90.8027, -2.0831, 1.441), lab2: lab(91.1528, -1.6435, 0.0447), de: 1.4441 },
  { lab1: lab(90.9257, -0.5406, -0.9208), lab2: lab(88.6381, -0.8985, -0.7239), de: 1.5381 },
  { lab1: lab(6.7747, -0.2908, -2.4247), lab2: lab(5.8714, -0.0985, -2.2286), de: 0.6377 },
  { lab1: lab(2.0776, 0.0795, -1.135), lab2: lab(0.9033, -0.0636, -0.5514), de: 0.9082 },
];

describe("CIEDE2000", () => {
  test.each(SHARMA_PAIRS)("matches the published pair ΔE $de", ({ lab1, lab2, de }) => {
    expect(deltaE00(lab1, lab2)).toBeCloseTo(de, 4);
    expect(deltaE00(lab2, lab1)).toBeCloseTo(de, 4);
  });

  test("is zero for identical colors", () => {
    const sample = lab(41.2, 55.4, 28.1);
    expect(deltaE00(sample, sample)).toBe(0);
    expect(hexDeltaE("#BF312E", "#bf312e")).toBe(0);
    expect(hexDeltaE("FF9016", "#FF9016")).toBe(0);
    expect(hexDeltaE("#BF312E", "not-a-color")).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("sRGB to Lab", () => {
  test("maps white, black, and red to known D65 values", () => {
    const white = hexToLab("#FFFFFF");
    expect(white.l).toBeCloseTo(100, 2);
    expect(white.a).toBeCloseTo(0, 2);
    expect(white.b).toBeCloseTo(0, 2);

    const black = hexToLab("#000000");
    expect(black.l).toBeCloseTo(0, 4);
    expect(black.a).toBeCloseTo(0, 4);
    expect(black.b).toBeCloseTo(0, 4);

    const red = hexToLab("#FF0000");
    expect(red.l).toBeCloseTo(53.2408, 2);
    expect(red.a).toBeCloseTo(80.0925, 2);
    expect(red.b).toBeCloseTo(67.2032, 2);
  });
});

describe("hex and closeness labels", () => {
  test("normalizes hex input", () => {
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("bf312e")).toBe("#BF312E");
    expect(normalizeHex("  #00ae42 ")).toBe("#00AE42");
    expect(normalizeHex("FF9016")).toBe("#FF9016");
    expect(normalizeHex("#FF9016FF")).toBe("#FF9016");
    expect(normalizeHex("red")).toBeNull();
    expect(normalizeHex("#12345")).toBeNull();
  });

  test("uses the published closeness bands", () => {
    expect(closeness(0).label).toBe("Near-identical");
    expect(closeness(1.99).label).toBe("Near-identical");
    expect(closeness(2).label).toBe("Close");
    expect(closeness(4.99).label).toBe("Close");
    expect(closeness(5).label).toBe("Noticeable");
    expect(closeness(10).label).toBe("Noticeable");
    expect(closeness(10.01).label).toBe("Rough");
  });
});
