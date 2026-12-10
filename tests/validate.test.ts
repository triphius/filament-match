import { describe, expect, test } from "vitest";
import dataset from "../data/filaments.json";
import { validateDataset } from "../scripts/validate-filaments.mjs";

describe("filament dataset", () => {
  test("passes the schema and the published anchor colors", () => {
    expect(validateDataset(dataset)).toEqual([]);
  });

  test("reports invented hex values and missing anchors", () => {
    const broken = {
      schema_version: 1,
      dataset_version: "2026-12-10",
      sources: [{ brand: "Example", url: "https://example.com", note: "test" }],
      filaments: [
        {
          id: "example-red",
          brand: "Example",
          line: "PLA",
          material: "PLA",
          finish: "matte",
          name: "Red",
          hex: "red",
          td: null,
          sku: null,
          source_url: "https://example.com/red",
          last_verified: "2026-12-10",
          uncertain: false,
          notes: null,
        },
      ],
    };
    const errors = validateDataset(broken);
    expect(errors.some((error: string) => error.includes("hex"))).toBe(true);
    expect(errors.some((error: string) => error.includes("Dark Red"))).toBe(true);
    expect(errors.some((error: string) => error.includes("Army Red"))).toBe(true);
  });
});
