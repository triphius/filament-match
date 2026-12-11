import { describe, expect, test } from "vitest";
import dataset from "../data/filaments.json";
import { filaments, sourceFromFilament } from "../src/lib/dataset";
import { rankMatches } from "../src/lib/match";

describe("dataset rules", () => {
  test("every color has a vendor, line, name, material, finish, and a hex or null", () => {
    const ids = new Set<string>();
    for (const filament of dataset.filaments) {
      expect(filament.brand).toBeTruthy();
      expect(filament.line).toBeTruthy();
      expect(filament.name).toBeTruthy();
      expect(filament.material).toBeTruthy();
      expect(filament.finish).toBeTruthy();
      expect(filament.hex === null || /^#[0-9A-F]{6}$/.test(filament.hex)).toBe(true);
      expect(ids.has(filament.id)).toBe(false);
      ids.add(filament.id);
    }
  });

  test("a PETG source matches a Bambu PETG color", () => {
    const petg = filaments.find((filament) => filament.id === "polymaker-polylite-petg-blue");
    expect(petg).toBeTruthy();
    const matches = rankMatches(sourceFromFilament(petg!), filaments, {
      brands: ["Bambu Lab"],
      topN: 8,
      material: "same",
      finish: "any",
      includeMulticolor: false,
    });
    expect(matches.some((match) => match.filament.brand === "Bambu Lab" && match.filament.material === "PETG")).toBe(true);
  });
});
