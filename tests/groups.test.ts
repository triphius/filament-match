import { describe, expect, test } from "vitest";
import { groupSources } from "../src/lib/groups";
import type { SourceColor } from "../src/lib/types";

function source(partial: Partial<SourceColor> & Pick<SourceColor, "key">): SourceColor {
  return {
    slot: 1,
    hex: "#000000",
    title: partial.key,
    brand: "Polymaker",
    line: null,
    name: null,
    material: "PLA",
    finish: "matte",
    td: null,
    catalogId: null,
    profile: null,
    vendor: "Polymaker",
    typeLabel: "PLA",
    used: true,
    usedGrams: null,
    plates: [],
    isSupport: false,
    inLibrary: false,
    identified: false,
    closestNote: null,
    ...partial,
  };
}

describe("result groups", () => {
  test("groups several plates and keeps unused filaments separate", () => {
    const groups = groupSources({
      usageKnown: true,
      plates: [
        { index: 1, name: "Desk tray" },
        { index: 2, name: "Cable clip" },
      ],
      sources: [
        source({ key: "a", plates: [1] }),
        source({ key: "b", plates: [2] }),
        source({ key: "c", used: false, plates: [] }),
      ],
    });
    expect(groups.map((group) => [group.title, group.sources.map((item) => item.key)])).toEqual([
      ["Desk tray", ["a"]],
      ["Cable clip", ["b"]],
      ["Unused in project", ["c"]],
    ]);
  });

  test("does not add a plate header when there is only one plate", () => {
    const groups = groupSources({
      usageKnown: true,
      plates: [{ index: 1, name: "Solo" }],
      sources: [source({ key: "a", plates: [1] }), source({ key: "b", used: false })],
    });
    expect(groups.map((group) => group.title)).toEqual([null, "Unused in project"]);
  });

  test("lists every color together when usage is unknown", () => {
    const groups = groupSources({
      usageKnown: false,
      plates: [],
      sources: [source({ key: "a", used: null }), source({ key: "b", used: null })],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.title).toBeNull();
    expect(groups[0]?.sources).toHaveLength(2);
  });
});
