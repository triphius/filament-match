import { describe, expect, test } from "vitest";
import { filaments, sourceFromFilament } from "../src/lib/dataset";
import { rankMatches } from "../src/lib/match";

const army = filaments.find((filament) => filament.id === "polymaker-polyterra-pla-matte-army-red");
if (!army) throw new Error("Army Red is missing from the dataset");

const bambuMatte = {
  brands: ["Bambu Lab"],
  topN: 3,
  material: "same" as const,
  finish: "same" as const,
};

describe("ranking", () => {
  test("matches PolyTerra Matte Army Red to Bambu PLA Matte Dark Red", () => {
    const matches = rankMatches(sourceFromFilament(army), filaments, bambuMatte);
    expect(matches).toHaveLength(3);
    expect(matches[0]?.filament).toMatchObject({
      id: "bambu-lab-pla-matte-dark-red",
      hex: "#BB3D43",
      line: "PLA Matte",
      finish: "matte",
    });
    expect(matches[0]?.deltaE).toBeGreaterThan(4);
    expect(matches[0]?.deltaE).toBeLessThan(6);
    expect(matches[0]?.closeness.label).toBe("Noticeable");
    expect(matches.every((match) => match.filament.brand === "Bambu Lab")).toBe(true);
    expect(matches.every((match) => match.filament.finish === "matte" && match.filament.material === "PLA")).toBe(true);
    expect(matches.map((match) => match.deltaE)).toEqual([...matches.map((match) => match.deltaE)].sort((a, b) => a - b));
  });

  test("keeps other finishes out until the filter allows them", () => {
    const same = rankMatches(sourceFromFilament(army), filaments, bambuMatte);
    const anyFinish = rankMatches(sourceFromFilament(army), filaments, { ...bambuMatte, finish: "any", topN: 8 });
    expect(same.some((match) => match.filament.finish !== "matte")).toBe(false);
    expect(anyFinish.some((match) => match.filament.finish !== "matte")).toBe(true);
  });

  test("does not return the source spool, and collapses the same hex", () => {
    const matches = rankMatches(sourceFromFilament(army), filaments, {
      brands: ["Polymaker"],
      topN: 3,
      material: "same",
      finish: "same",
    });
    expect(matches.some((match) => match.filament.id === army.id)).toBe(false);
    expect(matches[0]?.deltaE).toBe(0);
    expect(matches[0]?.filament.hex).toBe("#BF312E");
    expect(matches[0]?.filament.line).not.toBe("PolyTerra PLA");
    const listed = [matches[0]?.filament.line, ...(matches[0]?.alternates.map((item) => item.line) ?? [])];
    expect(new Set(listed).size).toBe(listed.length);
  });

  test("matches a catalog hex that has no hash instead of crashing", () => {
    const pumpkin = filaments.find((filament) => filament.hex === "#FF9016");
    if (!pumpkin) throw new Error("Pumpkin Orange is missing from the dataset");
    const bare = { ...pumpkin, id: "bare-pumpkin", hex: "FF9016" };
    const matches = rankMatches(sourceFromFilament(pumpkin), [bare], bambuMatte);
    expect(matches[0]?.filament.id).toBe("bare-pumpkin");
    expect(matches[0]?.deltaE).toBe(0);
  });

  test("returns nothing when no target brand is selected", () => {
    expect(rankMatches(sourceFromFilament(army), filaments, { ...bambuMatte, brands: [] })).toEqual([]);
  });
});
