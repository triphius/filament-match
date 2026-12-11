import raw from "../../data/filaments.json";
import { hexDeltaE } from "./color";
import { canonicalBrand, formatDelta, guessFinish, normalizeMaterial, profileLabel } from "./format";
import type { Dataset, Filament, ParsedFilament, SourceColor } from "./types";

/** A catalog color this close to the file hex is the identified color. */
const IDENTIFY_DELTA = 1;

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

export function filamentLabel(filament: Filament): string {
  return joinName(filament.name, filament.brand, filament.line);
}

export function toSourceColor(parsed: ParsedFilament): SourceColor | null {
  if (!parsed.hex) return null;
  const brand = canonicalBrand(parsed.vendor, parsed.settingsId);
  const line = lineFromProfile(parsed.settingsId, brand, filaments);
  const identity = resolveIdentity(parsed, parsed.hex, brand, line, filaments);
  return {
    key: `slot-${parsed.index}`,
    slot: parsed.index,
    hex: parsed.hex,
    title: identity.title,
    brand: identity.brand,
    line: identity.line,
    name: identity.name,
    material: normalizeMaterial(parsed.type) ?? identity.material,
    finish: identity.finish ?? guessFinish(parsed.settingsId),
    td: identity.td,
    catalogId: identity.catalogId,
    profile: parsed.settingsId,
    vendor: parsed.vendor,
    typeLabel: parsed.type,
    used: parsed.used,
    usedGrams: parsed.usedGrams,
    plates: parsed.plates,
    isSupport: parsed.isSupport,
    inLibrary: identity.catalogId != null,
    identified: identity.identified,
    closestNote: identity.closestNote,
  };
}

type Identity = {
  title: string;
  brand: string | null;
  line: string | null;
  name: string | null;
  material: string | null;
  finish: string | null;
  td: number | null;
  catalogId: string | null;
  identified: boolean;
  closestNote: string | null;
};

function resolveIdentity(
  parsed: ParsedFilament,
  hex: string,
  brand: string | null,
  line: string | null,
  catalog: Filament[],
): Identity {
  if (parsed.fileName) {
    const named = matchCatalogName(parsed.fileName, brand, line, catalog);
    if (named) return fromCatalog(named);
    return {
      title: joinName(parsed.fileName, brand, line),
      brand,
      line,
      name: parsed.fileName,
      material: null,
      finish: null,
      td: null,
      catalogId: null,
      identified: false,
      closestNote: null,
    };
  }

  const byId = parsed.idHint ? findByIdOrSku(parsed.idHint, brand, catalog) : null;
  if (byId) return fromCatalog(byId);

  const pool = filterPool(catalog, brand, line);
  const best = closestIn(pool, hex, parsed.settingsId);
  if (best && best.deltaE < IDENTIFY_DELTA) return fromCatalog(best.filament);
  return {
    title: hex,
    brand,
    line,
    name: null,
    material: null,
    finish: null,
    td: null,
    catalogId: null,
    identified: false,
    closestNote: best
      ? `Closest known: ${filamentLabel(best.filament)} (ΔE ${formatDelta(best.deltaE)}).`
      : null,
  };
}

function fromCatalog(filament: Filament): Identity {
  return {
    title: filamentLabel(filament),
    brand: filament.brand,
    line: filament.line,
    name: filament.name,
    material: filament.material,
    finish: filament.finish,
    td: filament.td,
    catalogId: filament.id,
    identified: true,
    closestNote: null,
  };
}

function joinName(name: string, brand: string | null, line: string | null): string {
  let title = name.trim();
  const has = (part: string) => title.toLowerCase().includes(part.toLowerCase());
  if (line && !has(line)) title = `${line} ${title}`;
  if (brand && !has(brand)) title = `${brand} ${title}`;
  return title;
}

function lineFromProfile(settingsId: string | null, brand: string | null, catalog: Filament[]): string | null {
  const text = profileLabel(settingsId)?.toLowerCase();
  if (!text) return null;
  const lines = [
    ...new Set(catalog.filter((filament) => brand == null || filament.brand === brand).map((filament) => filament.line)),
  ];
  const hits = lines.filter((line) => text.includes(line.toLowerCase()));
  hits.sort((a, b) => b.length - a.length);
  return hits[0] ?? null;
}

function filterPool(catalog: Filament[], brand: string | null, line: string | null): Filament[] {
  return catalog.filter((filament) => {
    if (brand && filament.brand !== brand) return false;
    if (line && filament.line !== line) return false;
    return true;
  });
}

function matchCatalogName(
  fileName: string,
  brand: string | null,
  line: string | null,
  catalog: Filament[],
): Filament | null {
  const needle = fileName.trim().toLowerCase();
  const hits = filterPool(catalog, brand, line).filter((filament) => {
    const name = filament.name.toLowerCase();
    const withLine = `${filament.line} ${filament.name}`.toLowerCase();
    return name === needle || withLine === needle || filamentLabel(filament).toLowerCase() === needle;
  });
  return hits.length === 1 ? hits[0] : null;
}

function findByIdOrSku(hint: string, brand: string | null, catalog: Filament[]): Filament | null {
  const needle = hint.trim().toLowerCase();
  let hits = catalog.filter(
    (filament) => filament.sku?.toLowerCase() === needle || filament.id.toLowerCase() === needle,
  );
  if (brand) {
    const branded = hits.filter((filament) => filament.brand === brand);
    if (branded.length > 0) hits = branded;
  }
  return hits.length === 1 ? hits[0] : null;
}

function closestIn(
  pool: Filament[],
  hex: string,
  settingsId: string | null,
): { filament: Filament; deltaE: number } | null {
  const profile = settingsId?.toLowerCase() ?? "";
  let best: { filament: Filament; deltaE: number } | null = null;
  for (const filament of pool) {
    if (!filament.hex) continue;
    const deltaE = filament.hex.toLowerCase() === hex.toLowerCase() ? 0 : hexDeltaE(hex, filament.hex);
    if (!best || deltaE < best.deltaE - 1e-6) {
      best = { filament, deltaE };
      continue;
    }
    if (best && Math.abs(deltaE - best.deltaE) <= 1e-6) {
      const nameHit = profile.includes(filament.name.toLowerCase());
      const bestHit = profile.includes(best.filament.name.toLowerCase());
      if (nameHit && !bestHit) best = { filament, deltaE };
    }
  }
  return best;
}

export function sourceFromFilament(filament: Filament): SourceColor {
  return {
    key: `catalog-${filament.id}`,
    slot: null,
    hex: filament.hex ?? "",
    title: filamentLabel(filament),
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
    identified: true,
    closestNote: null,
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
    identified: false,
    closestNote: null,
  };
}
