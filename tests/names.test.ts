import { describe, expect, test } from "vitest";
import { hexDeltaE } from "../src/lib/color";
import { toSourceColor } from "../src/lib/dataset";
import type { ParsedFilament } from "../src/lib/types";

function slot(overrides: Partial<ParsedFilament> & Pick<ParsedFilament, "hex">): ParsedFilament {
  return {
    index: 1,
    type: "PLA",
    vendor: "Polymaker",
    settingsId: "PolyTerra PLA @BBL X1C 0.4 nozzle",
    filamentId: null,
    fileName: null,
    idHint: null,
    isSupport: false,
    used: true,
    usedGrams: null,
    plates: [1],
    ...overrides,
  };
}

describe("source filament names", () => {
  test("builds the full catalog name from an exact hex in the known line", () => {
    const source = toSourceColor(slot({ hex: "#BF312E" }));
    expect(source).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Army Red",
      identified: true,
      closestNote: null,
      line: "PolyTerra PLA",
    });
  });

  test("treats a near-exact hex as that color", () => {
    expect(hexDeltaE("#BF312E", "#C0312E")).toBeLessThan(1);
    const source = toSourceColor(slot({ hex: "#C0312E" }));
    expect(source).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Army Red",
      identified: true,
    });
  });

  test("does not claim a color when the nearest hex is farther than ΔE 1", () => {
    expect(hexDeltaE("#BF312E", "#C0413E")).toBeGreaterThan(1);
    const source = toSourceColor(slot({ hex: "#C0413E" }));
    expect(source?.identified).toBe(false);
    expect(source?.title).toBe("#C0413E");
    expect(source?.closestNote).toMatch(/^Closest known: Polymaker PolyTerra PLA /);
    expect(source?.closestNote).toMatch(/ΔE /);
    expect(source?.closestNote).not.toContain("PolyLite");
  });

  test("stays inside the known line instead of jumping to a closer other line", () => {
    const source = toSourceColor(slot({ hex: "#30A45F" }));
    expect(source?.identified).toBe(false);
    expect(source?.title).toBe("#30A45F");
    expect(source?.closestNote).toContain("PolyTerra PLA");
    expect(source?.closestNote).not.toContain("PolyLite PLA Green");
  });

  test("uses a name written in the file before the hex lookup", () => {
    const source = toSourceColor(slot({ hex: "#BF312E", fileName: "Brick Red" }));
    expect(source).toMatchObject({
      title: "Polymaker PolyTerra PLA Brick Red",
      identified: false,
      name: "Brick Red",
      closestNote: null,
    });
  });

  test("accepts a catalog name supplied by the file", () => {
    const source = toSourceColor(slot({ hex: "#111111", fileName: "Matte Army Red" }));
    expect(source).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Army Red",
      identified: true,
      catalogId: "polymaker-polyterra-pla-matte-army-red",
    });
  });

  test("resolves filament_ids when they are a known SKU", () => {
    const source = toSourceColor(slot({ hex: "#111111", idHint: "PM70955" }));
    expect(source).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Army Red",
      identified: true,
    });
  });

  test("does not invent a name for an unknown vendor", () => {
    const source = toSourceColor(
      slot({
        hex: "#123456",
        vendor: "Generic",
        settingsId: null,
        type: null,
      }),
    );
    expect(source).toMatchObject({
      title: "#123456",
      identified: false,
      name: null,
      closestNote: null,
    });
  });
});
