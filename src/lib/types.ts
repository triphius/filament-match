export type Filament = {
  id: string;
  brand: string;
  line: string;
  material: string;
  finish: string;
  name: string;
  hex: string | null;
  td: number | null;
  sku: string | null;
  source_url: string;
  last_verified: string;
  uncertain: boolean;
  notes: string | null;
  multicolor: boolean;
  discontinued: boolean;
};

export type Dataset = {
  schema_version: number;
  dataset_version: string;
  notes: string;
  sources: { brand: string; url: string; note: string }[];
  filaments: Filament[];
};

export type SourceColor = {
  key: string;
  slot: number | null;
  hex: string;
  title: string;
  brand: string | null;
  line: string | null;
  name: string | null;
  material: string | null;
  finish: string | null;
  td: number | null;
  catalogId: string | null;
  profile: string | null;
  vendor: string | null;
  typeLabel: string | null;
  used: boolean | null;
  usedGrams: number | null;
  plates: number[];
  isSupport: boolean;
  inLibrary: boolean;
  /** True when the color name is the catalog color, not a guess. */
  identified: boolean;
  /** Set when the hex was not identified. Never used as the color's name. */
  closestNote: string | null;
};

export type ParsedPlate = {
  index: number;
  name: string;
};

export type ParsedFilament = {
  index: number;
  hex: string | null;
  type: string | null;
  vendor: string | null;
  settingsId: string | null;
  filamentId: string | null;
  /** A color name written in the file, when one exists. */
  fileName: string | null;
  /** A per-slot id or SKU from the file, such as filament_ids. */
  idHint: string | null;
  isSupport: boolean;
  used: boolean | null;
  usedGrams: number | null;
  plates: number[];
};

export type ParseSuccess = {
  ok: true;
  format: "bambu" | "prusa";
  filaments: ParsedFilament[];
  plates: ParsedPlate[];
  usageKnown: boolean;
  warnings: string[];
};

export type ParseResult = ParseSuccess | { ok: false; message: string };

export type MatchFilters = {
  brands: string[];
  topN: number;
  material: "same" | "any" | string;
  finish: "same" | "any" | string;
  includeMulticolor?: boolean;
};

export type RankedMatch = {
  filament: Filament;
  deltaE: number;
  closeness: Closeness;
  sameFinish: boolean;
  sameMaterial: boolean;
  tdMismatch: boolean;
  alternates: Filament[];
};

export type Closeness = {
  id: "near" | "close" | "notice" | "rough";
  label: string;
};
