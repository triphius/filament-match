import { hexDeltaE } from "./color";
import { closeness, tdMismatch } from "./format";
import type { Filament, MatchFilters, RankedMatch, SourceColor } from "./types";

/** Added to the sort score of a different finish when other finishes are allowed. The displayed ΔE stays exact. */
export const FINISH_MISMATCH_PENALTY = 2.5;

export function rankMatches(source: SourceColor, catalog: Filament[], filters: MatchFilters): RankedMatch[] {
  if (!source.hex || filters.brands.length === 0 || filters.topN <= 0) return [];

  const wantedMaterial = resolveChoice(filters.material, source.material);
  const wantedFinish = resolveChoice(filters.finish, source.finish);
  const brandSet = new Set(filters.brands);
  const groups = new Map<string, Scored[]>();

  for (const filament of catalog) {
    if (!filament.hex) continue;
    if (filament.multicolor && !filters.includeMulticolor) continue;
    if (!brandSet.has(filament.brand)) continue;
    if (isSelf(source, filament)) continue;
    if (wantedMaterial && filament.material !== wantedMaterial) continue;
    if (wantedFinish && filament.finish !== wantedFinish) continue;

    const deltaE = hexDeltaE(source.hex, filament.hex);
    if (!Number.isFinite(deltaE)) continue;
    const sameFinish = source.finish != null && filament.finish === source.finish;
    const penalty =
      filters.finish === "any" && source.finish != null && !sameFinish ? FINISH_MISMATCH_PENALTY : 0;
    const scored: Scored = {
      filament,
      deltaE,
      score: deltaE + penalty,
      sameFinish,
      sameMaterial: source.material != null && filament.material === source.material,
    };
    const group = groups.get(filament.hex);
    if (group) group.push(scored);
    else groups.set(filament.hex, [scored]);
  }

  const ranked = [...groups.values()]
    .map((group) => pickPrimary(group, source))
    .sort((a, b) => a.score - b.score || a.deltaE - b.deltaE || a.filament.name.localeCompare(b.filament.name));

  const perBrand = new Map<string, typeof ranked>();
  for (const item of ranked) {
    const list = perBrand.get(item.filament.brand) ?? [];
    if (list.length >= filters.topN) continue;
    list.push(item);
    perBrand.set(item.filament.brand, list);
  }
  const brandOrder = [
    ...filters.brands.filter((brand) => brand === "Bambu Lab"),
    ...filters.brands.filter((brand) => brand !== "Bambu Lab"),
  ];

  return brandOrder.flatMap((brand) => perBrand.get(brand) ?? []).map((item) => ({
    filament: item.filament,
    deltaE: item.deltaE,
    closeness: closeness(item.deltaE),
    sameFinish: item.sameFinish,
    sameMaterial: item.sameMaterial,
    tdMismatch: source.td != null && item.filament.td != null ? tdMismatch(source.td, item.filament.td) : false,
    alternates: item.alternates,
  }));
}

type Scored = {
  filament: Filament;
  deltaE: number;
  score: number;
  sameFinish: boolean;
  sameMaterial: boolean;
  alternates?: Filament[];
};

function resolveChoice(choice: "same" | "any" | string, sourceValue: string | null): string | null {
  if (choice === "any") return null;
  if (choice === "same") return sourceValue;
  return choice;
}

function isSelf(source: SourceColor, filament: Filament): boolean {
  if (source.catalogId && filament.id === source.catalogId) return true;
  return (
    source.brand != null &&
    source.line != null &&
    filament.brand === source.brand &&
    filament.line === source.line &&
    filament.hex === source.hex
  );
}

function pickPrimary(group: Scored[], source: SourceColor): Scored & { alternates: Filament[] } {
  const ordered = [...group].sort((a, b) => {
    const rankA = linePreference(a.filament, source);
    const rankB = linePreference(b.filament, source);
    if (rankA !== rankB) return rankA - rankB;
    return a.filament.line.localeCompare(b.filament.line) || a.filament.name.localeCompare(b.filament.name);
  });
  const [primary, ...rest] = ordered;
  const seen = new Set<string>([`${primary.filament.line}|${primary.filament.name}`]);
  const alternates: Filament[] = [];
  for (const item of rest) {
    const key = `${item.filament.line}|${item.filament.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    alternates.push(item.filament);
    if (alternates.length === 3) break;
  }
  return { ...primary, alternates };
}

function linePreference(filament: Filament, source: SourceColor): number {
  const profile = source.profile?.toLowerCase() ?? "";
  if (profile && profile.includes(filament.line.toLowerCase())) return 0;
  if (/refill/i.test(filament.line)) return 2;
  return 1;
}
