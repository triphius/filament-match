import type { ParsedPlate, SourceColor } from "./types";

export type ResultGroup = {
  key: string;
  title: string | null;
  note: string | null;
  sources: SourceColor[];
};

/** Plate grouping rules from v0.2: several plates get headers, one plate does not, unused stays separate. */
export function groupSources(input: {
  usageKnown: boolean;
  plates: ParsedPlate[];
  sources: SourceColor[];
}): ResultGroup[] {
  if (!input.usageKnown) {
    return [{ key: "all", title: null, note: null, sources: input.sources }];
  }

  const unused = input.sources.filter((source) => source.used === false);
  const groups: ResultGroup[] = [];

  if (input.plates.length > 1) {
    for (const plate of input.plates) {
      groups.push({
        key: `plate-${plate.index}`,
        title: plate.name,
        note: null,
        sources: input.sources.filter((source) => source.used !== false && source.plates.includes(plate.index)),
      });
    }
  } else {
    groups.push({
      key: "used",
      title: null,
      note: null,
      sources: input.sources.filter((source) => source.used === true),
    });
  }

  if (unused.length > 0) {
    groups.push({
      key: "unused",
      title: "Unused in project",
      note: "In the file, not used on a plate.",
      sources: unused,
    });
  }

  return groups;
}
