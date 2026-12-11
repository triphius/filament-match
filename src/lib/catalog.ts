import { hexDeltaE } from "./color";
import type { Filament } from "./types";

export type CatalogSource = "official" | "community";

export type CatalogFilament = Filament & {
  catalogSource: CatalogSource;
  alternateHex: string | null;
};

export type SpoolRecord = {
  id: number | string;
  vendor: string;
  name: string;
  hex: string | null;
  remainingGrams: number | null;
  location: string | null;
  archived: boolean;
};

export type InventoryMatch = {
  method: "name" | "hex";
  spoolCount: number;
  remainingGrams: number;
  locations: string[];
};

const NAME_DELTA = 2;

export function mergeCatalogs(input: {
  bundled: Filament[];
  officialLive?: Filament[] | null;
  community?: Filament[] | null;
}): CatalogFilament[] {
  const live = input.officialLive && input.officialLive.length > 0 ? input.officialLive : input.bundled;
  const officialRows: CatalogFilament[] = live.map((filament) => ({
    ...filament,
    catalogSource: "official",
    alternateHex: null,
  }));
  if (input.officialLive && input.officialLive.length > 0) {
    const seen = new Set(officialRows.map((filament) => filament.id));
    for (const filament of input.bundled) {
      if (seen.has(filament.id)) continue;
      officialRows.push({ ...filament, catalogSource: "official", alternateHex: null });
    }
  }
  const officialByKey = new Map<string, CatalogFilament[]>();
  for (const filament of officialRows) {
    const key = keyOf(filament);
    const group = officialByKey.get(key);
    if (group) group.push(filament);
    else officialByKey.set(key, [filament]);
  }
  const communityOnly = new Map<string, CatalogFilament>();
  for (const filament of input.community ?? []) {
    const key = keyOf(filament);
    const existing = officialByKey.get(key);
    if (existing) {
      for (const row of existing) {
        if (row.hex && filament.hex && row.hex.toUpperCase() !== filament.hex.toUpperCase()) {
          row.alternateHex = normalizeHex(filament.hex);
        }
      }
      continue;
    }
    const prior = communityOnly.get(key);
    if (!prior) {
      communityOnly.set(key, { ...filament, catalogSource: "community", alternateHex: null });
      continue;
    }
    if (prior.hex && filament.hex && prior.hex.toUpperCase() !== filament.hex.toUpperCase() && !prior.alternateHex) {
      prior.alternateHex = normalizeHex(filament.hex);
    }
  }
  return [...officialRows, ...communityOnly.values()];
}

export function applyFetchResult<T>(previous: T | null, result: { ok: true; value: T } | { ok: false; error: string }): {
  value: T | null;
  error: string | null;
} {
  if (result.ok) return { value: result.value, error: null };
  return { value: previous, error: result.error };
}

export function scheduleDue(schedule: "off" | "daily" | "weekly", lastRun: string | null, now: Date): boolean {
  if (schedule === "off") return false;
  if (!lastRun) return true;
  const previous = new Date(lastRun).getTime();
  if (Number.isNaN(previous)) return true;
  const elapsed = now.getTime() - previous;
  const day = 24 * 60 * 60 * 1000;
  return schedule === "daily" ? elapsed >= day : elapsed >= 7 * day;
}

export function matchInventory(filament: { brand: string; name: string; hex: string | null }, spools: SpoolRecord[]): InventoryMatch | null {
  const active = spools.filter((spool) => !spool.archived);
  const byName = active.filter(
    (spool) => normalize(spool.vendor) === normalize(filament.brand) && namesClose(filament.name, spool.name),
  );
  const chosen = byName.length > 0 ? { method: "name" as const, rows: byName } : hexMatches(filament.hex, active);
  if (!chosen || chosen.rows.length === 0) return null;
  const locations = [...new Set(chosen.rows.map((row) => row.location).filter((item): item is string => Boolean(item)))];
  return {
    method: chosen.method,
    spoolCount: chosen.rows.length,
    remainingGrams: chosen.rows.reduce((sum, row) => sum + (row.remainingGrams ?? 0), 0),
    locations,
  };
}

function hexMatches(hex: string | null, spools: SpoolRecord[]): { method: "hex"; rows: SpoolRecord[] } | null {
  if (!hex) return null;
  const rows = spools.filter((spool) => {
    if (!spool.hex) return false;
    return hexDeltaE(normalizeHex(hex), normalizeHex(spool.hex)) <= NAME_DELTA;
  });
  return rows.length > 0 ? { method: "hex", rows } : null;
}

function namesClose(colorName: string, spoolName: string): boolean {
  const color = normalize(colorName);
  const spool = normalize(spoolName);
  return color === spool || spool.includes(color) || color.includes(spool);
}

function keyOf(filament: { brand: string; line: string; name: string }): string {
  return `${normalize(filament.brand)}|${normalize(filament.line)}|${normalize(filament.name)}`;
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeHex(value: string): string {
  const digits = value.trim().replace(/^#/, "");
  return `#${digits.toUpperCase()}`;
}

const KNOWN_FINISHES = new Set([
  "basic",
  "standard",
  "matte",
  "silk",
  "metallic",
  "satin",
  "translucent",
  "neon",
  "galaxy",
  "glow",
  "marble",
  "starlight",
  "celestial",
  "special",
  "sparkle",
  "wood",
  "aero",
  "cf",
  "gf",
  "gradient",
  "support",
]);

/** Turn a SpoolmanDB compiled row, or an already-normalized filament, into the catalog shape. */
export function normalizeCommunity(rows: unknown[]): Filament[] {
  const out: Filament[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const brand = text(item.brand) || text(item.manufacturer);
    const name = text(item.name);
    if (!brand || !name) continue;
    const material = text(item.material) || "Other";
    const line = text(item.line) || material;
    const hexes = collectHexes(item);
    const extra = hexes.slice(1);
    out.push({
      id: text(item.id) || `community-${slug(brand)}-${slug(line)}-${slug(name)}`,
      brand,
      line,
      material,
      finish: mapFinish(item),
      name,
      hex: hexes[0] ?? null,
      td: numberOrNull(item.td) ?? numberOrNull(item.transmission_distance),
      sku: null,
      source_url: text(item.source_url) || "https://github.com/Donkie/SpoolmanDB",
      last_verified: text(item.last_verified) || "2026-12-11",
      uncertain: Boolean(item.uncertain),
      notes: text(item.notes) || (extra.length > 0 ? `Other community hexes: ${extra.join(", ")}` : null),
      multicolor: Boolean(item.multicolor) || Boolean(item.multi_color_direction) || hexes.length > 1,
      discontinued: Boolean(item.discontinued),
    });
  }
  return out;
}

function collectHexes(item: Record<string, unknown>): string[] {
  const values: unknown[] = [];
  if (Array.isArray(item.color_hexes)) values.push(...item.color_hexes);
  if (item.color_hex) values.push(item.color_hex);
  if (item.hex) values.push(item.hex);
  const hexes: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;
    const hex = normalizeHex(value);
    if (/^#[0-9A-F]{6}$/.test(hex) && !hexes.includes(hex)) hexes.push(hex);
  }
  return hexes;
}

function mapFinish(item: Record<string, unknown>): string {
  const finish = text(item.finish);
  if (finish && KNOWN_FINISHES.has(finish)) return finish;
  if (finish === "glossy") return "basic";
  const pattern = text(item.pattern);
  if (pattern && KNOWN_FINISHES.has(pattern)) return pattern;
  if (item.glow === true) return "glow";
  if (item.translucent === true) return "translucent";
  return "basic";
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
