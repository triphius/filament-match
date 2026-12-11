import { describe, expect, test } from "vitest";
import { applyFetchResult, matchInventory, mergeCatalogs, normalizeCommunity, scheduleDue } from "../src/lib/catalog";
import type { Filament } from "../src/lib/types";

function filament(partial: Partial<Filament> & Pick<Filament, "id" | "brand" | "line" | "name" | "hex">): Filament {
  return {
    material: "PLA",
    finish: "basic",
    td: null,
    sku: null,
    source_url: "https://example.com",
    last_verified: "2026-12-11",
    uncertain: false,
    notes: null,
    multicolor: false,
    discontinued: false,
    ...partial,
  };
}

describe("catalog merge", () => {
  test("prefers official and keeps a differing community hex", () => {
    const bundled = [filament({ id: "a", brand: "Polymaker", line: "PolyTerra PLA", name: "Army Red", hex: "#BF312E" })];
    const community = [filament({ id: "c", brand: "Polymaker", line: "PolyTerra PLA", name: "Army Red", hex: "#AA0000" })];
    const merged = mergeCatalogs({ bundled, community });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.catalogSource).toBe("official");
    expect(merged[0]?.hex).toBe("#BF312E");
    expect(merged[0]?.alternateHex).toBe("#AA0000");
  });

  test("maps a SpoolmanDB row and lets the official hex win", () => {
    const bundled = [filament({ id: "bambu-lab-abs-azure", brand: "Bambu Lab", line: "ABS", name: "Azure", hex: "#489FDF", material: "ABS" })];
    const community = normalizeCommunity([
      { id: "bambu_azure", manufacturer: "Bambu Lab", name: "Azure", material: "ABS", color_hex: "0000ff" },
      { manufacturer: "eSun", name: "Fire Engine Red", material: "PLA", color_hex: "C8102E", finish: "matte" },
    ]);
    const merged = mergeCatalogs({ bundled, community });
    const azure = merged.find((item) => item.name === "Azure");
    const esun = merged.find((item) => item.brand === "eSun");
    expect(azure?.catalogSource).toBe("official");
    expect(azure?.hex).toBe("#489FDF");
    expect(azure?.alternateHex).toBe("#0000FF");
    expect(esun?.catalogSource).toBe("community");
    expect(esun?.line).toBe("PLA");
    expect(esun?.finish).toBe("matte");
    const duplicated = normalizeCommunity([
      { manufacturer: "eSun", name: "Fire Engine Red", material: "PLA", color_hex: "C8102E" },
      { manufacturer: "eSun", name: "Fire Engine Red", material: "PLA", color_hex: "C8102E", weight: 2000 },
    ]);
    expect(mergeCatalogs({ bundled: [], community: duplicated })).toHaveLength(1);
  });

  test("keeps official rows that share a name", () => {
    const bundled = [
      filament({ id: "one", brand: "Polymaker", line: "PolyLite PETG", name: "Blue", hex: "#003276" }),
      filament({ id: "two", brand: "Polymaker", line: "PolyLite PETG", name: "Blue", hex: "#0047BB" }),
    ];
    const merged = mergeCatalogs({ bundled, community: [] });
    expect(merged.map((item) => item.id)).toEqual(["one", "two"]);
  });

  test("keeps the previous catalog when a fetch fails", () => {
    const previous = [filament({ id: "a", brand: "Bambu Lab", line: "PETG HF", name: "Blue", hex: "#002E96" })];
    const result = applyFetchResult(previous, { ok: false, error: "timeout" });
    expect(result.value).toEqual(previous);
    expect(result.error).toBe("timeout");
  });
});

describe("scheduler", () => {
  test("stays off until a schedule is chosen", () => {
    expect(scheduleDue("off", null, new Date("2026-12-11T00:00:00Z"))).toBe(false);
    expect(scheduleDue("daily", "2026-12-11T00:00:00Z", new Date("2026-12-11T12:00:00Z"))).toBe(false);
    expect(scheduleDue("weekly", "2026-12-01T00:00:00Z", new Date("2026-12-11T00:00:00Z"))).toBe(true);
  });
});

describe("Spoolman matching", () => {
  test("matches vendor and color name, then hex within ΔE 2", () => {
    const named = matchInventory(
      { brand: "Polymaker", name: "Matte Army Red", hex: "#BF312E" },
      [
        { id: 1, vendor: "Polymaker", name: "PolyTerra PLA Matte Army Red", hex: "#111111", remainingGrams: 400, location: "Shelf", archived: false },
        { id: 2, vendor: "Polymaker", name: "Other", hex: "#BF312E", remainingGrams: 10, location: "Bin", archived: true },
      ],
    );
    expect(named).toMatchObject({ method: "name", spoolCount: 1, remainingGrams: 400, locations: ["Shelf"] });

    const byHex = matchInventory(
      { brand: "Bambu Lab", name: "Indigo Blue", hex: "#002E96" },
      [{ id: 3, vendor: "Bambu", name: "Mystery", hex: "#0030A0", remainingGrams: 200, location: "AMS", archived: false }],
    );
    expect(byHex?.method).toBe("hex");
    expect(byHex?.spoolCount).toBe(1);
  });
});
