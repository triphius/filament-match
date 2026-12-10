import raw from "../../data/filaments.json";
import { canonicalBrand, guessFinish, normalizeMaterial, profileLabel } from "./format";
import type { Dataset, Filament, ParsedFilament, SourceColor } from "./types";

export const dataset = raw as Dataset;
export const filaments: Filament[] = dataset.filaments;

export const brands: string[] = [...new Set(filaments.map((filament) => filament.brand))].sort((a, b) =>
  a.localeCompare(b),
);

export const materials: string[] = [...new Set(filaments.map((filament) => filament.material))].sort((a, b) =>
  a.localeCompare(b),
);

export const finishes: string[] = [...new Set(filaments.map((filament) => filament.finish))].sort((a, b) =>
  a.localeCompare(b),
);

export function identifySource(
  hex: string,
  brand: string | null,
  settingsId: string | null,
  catalog: Filament[],
): Filament | null {
  const hits = catalog.filter((filament) => filament.hex === hex && (brand == null || filament.brand === brand));
  if (hits.length === 0) return null;
  if (hits.length === 1 || !settingsId) return hits[0];

  const text = settingsId.toLowerCase();
  const byLine = hits.filter((filament) => text.includes(filament.line.toLowerCase()));
  if (byLine.length === 1) return byLine[0];
  const pool = byLine.length > 0 ? byLine : hits;
  const byName = pool.find((filament) => text.includes(filament.name.toLowerCase()));
  return byName ?? pool[0];
}

export function toSourceColor(parsed: ParsedFilament): SourceColor | null {
  if (!parsed.hex) return null;
  const brand = canonicalBrand(parsed.vendor, parsed.settingsId);
  const identified = identifySource(parsed.hex, brand, parsed.settingsId, filaments);
  return {
    key: `slot-${parsed.index}`,
    slot: parsed.index,
    hex: parsed.hex,
    title: identified?.name ?? profileLabel(parsed.settingsId) ?? parsed.hex,
    brand: identified?.brand ?? brand,
    line: identified?.line ?? null,
    name: identified?.name ?? null,
    material: normalizeMaterial(parsed.type) ?? identified?.material ?? null,
    finish: identified?.finish ?? guessFinish(parsed.settingsId),
    td: identified?.td ?? null,
    catalogId: identified?.id ?? null,
    profile: parsed.settingsId,
    vendor: parsed.vendor,
    typeLabel: parsed.type,
    used: parsed.used,
    usedGrams: parsed.usedGrams,
    plates: parsed.plates,
    isSupport: parsed.isSupport,
    inLibrary: identified != null,
  };
}

export function sourceFromFilament(filament: Filament): SourceColor {
  return {
    key: `catalog-${filament.id}`,
    slot: null,
    hex: filament.hex,
    title: filament.name,
    brand: filament.brand,
    line: filament.line,
    name: filament.name,
    material: filament.material,
    finish: filament.finish,
    td: filament.td,
    catalogId: filament.id,
    profile: `${filament.line} ${filament.name}`,
    vendor: filament.brand,
    typeLabel: filament.material,
    used: null,
    usedGrams: null,
    plates: [],
    isSupport: false,
    inLibrary: true,
  };
}

export function sourceFromHex(hex: string, fields: { name: string; material: string; finish: string }): SourceColor {
  const title = fields.name.trim() || hex;
  return {
    key: `hex-${hex}`,
    slot: null,
    hex,
    title,
    brand: null,
    line: null,
    name: fields.name.trim() || null,
    material: fields.material || null,
    finish: fields.finish || null,
    td: null,
    catalogId: null,
    profile: null,
    vendor: null,
    typeLabel: fields.material || null,
    used: null,
    usedGrams: null,
    plates: [],
    isSupport: false,
    inLibrary: false,
  };
}
