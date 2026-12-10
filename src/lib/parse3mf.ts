import JSZip from "jszip";
import type { ParsedFilament, ParseResult } from "./types";
import { normalizeHex } from "./color";

const NO_FILAMENT_DATA =
  "This file has no filament data. Generic and OpenSCAD 3MF files usually contain only the mesh, not a slicer filament list.";

export async function parse3mf(data: ArrayBuffer | Uint8Array): Promise<ParseResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    return {
      ok: false,
      message: "This file is not a 3MF archive. Filament Match reads .3mf project files, which are zip archives.",
    };
  }

  const projectEntry = findEntry(zip, ["Metadata/project_settings.config"]);
  const prusaEntry = findEntry(zip, ["Metadata/Slic3r_PE.config", "Metadata/Prusa_Slicer.config"]);

  if (projectEntry) {
    const text = stripBom(await projectEntry.async("string"));
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      if (!prusaEntry) {
        return {
          ok: false,
          message: "Found Metadata/project_settings.config, but it isn't valid JSON, so the filament list couldn't be read.",
        };
      }
      json = null;
    }
    if (json && typeof json === "object" && !Array.isArray(json) && hasFilamentKeys(json as Record<string, unknown>)) {
      const parsed = parseBambuProject(json as Record<string, unknown>);
      if (!parsed.ok) return parsed;
      const usage = await readBambuUsage(zip);
      return applyUsage(parsed.filaments, parsed.warnings, "bambu", usage);
    }
  }

  if (prusaEntry) {
    return parsePrusa(await prusaEntry.async("string"));
  }

  if (projectEntry) {
    return {
      ok: false,
      message:
        "This 3MF has project settings, but no filament list. filament_colour and the related arrays are missing.",
    };
  }

  return { ok: false, message: NO_FILAMENT_DATA };
}

function parseBambuProject(settings: Record<string, unknown>): { ok: true; filaments: ParsedFilament[]; warnings: string[] } | { ok: false; message: string } {
  const colours = asList(settings.filament_colour);
  const types = asList(settings.filament_type);
  const vendors = asList(settings.filament_vendor);
  const settingsIds = asList(settings.filament_settings_id);
  const ids = asList(settings.filament_ids);
  const supports = asList(settings.filament_is_support);
  const count = Math.max(colours.length, types.length, vendors.length, settingsIds.length, ids.length, supports.length);
  if (count === 0) {
    return { ok: false, message: "The project settings include a filament list, but it is empty." };
  }

  const warnings: string[] = [];
  const filaments: ParsedFilament[] = [];
  for (let index = 0; index < count; index += 1) {
    const rawColor = colours[index] ?? "";
    const hex = rawColor.trim() ? normalizeHex(rawColor) : null;
    if (rawColor.trim() && !hex) {
      warnings.push(`Slot ${index + 1} has a color value that isn't a hex code (${rawColor.trim()}).`);
    } else if (!rawColor.trim()) {
      warnings.push(`Slot ${index + 1} has no color in the project file.`);
    }
    filaments.push({
      index: index + 1,
      hex,
      type: clean(types[index]),
      vendor: clean(vendors[index]),
      settingsId: clean(settingsIds[index]),
      filamentId: clean(ids[index]),
      isSupport: isTruthyFlag(supports[index]),
      used: null,
      usedGrams: null,
      plates: [],
    });
  }

  if (filaments.every((filament) => filament.hex == null)) {
    return {
      ok: false,
      message: "This 3MF lists filament slots, but none of them have a usable color.",
    };
  }

  return { ok: true, filaments, warnings };
}

type Usage = {
  known: boolean;
  byIndex: Map<number, { used: boolean; grams: number | null; plates: number[] }>;
};

async function readBambuUsage(zip: JSZip): Promise<Usage> {
  const slice = findEntry(zip, ["Metadata/slice_info.config"]);
  const model = findEntry(zip, ["Metadata/model_settings.config"]);
  const fromSlice = slice ? parseSliceInfo(await slice.async("string")) : null;
  if (fromSlice && fromSlice.some((item) => item.used)) {
    return { known: true, byIndex: toUsageMap(fromSlice) };
  }
  const extruders = model ? parseExtruders(await model.async("string")) : new Set<number>();
  if (extruders.size > 0) {
    return {
      known: true,
      byIndex: new Map(
        [...extruders].map((index) => [index, { used: true, grams: null, plates: [] }]),
      ),
    };
  }
  if (fromSlice) {
    return { known: true, byIndex: toUsageMap(fromSlice) };
  }
  return { known: false, byIndex: new Map() };
}

function applyUsage(
  filaments: ParsedFilament[],
  warnings: string[],
  format: "bambu" | "prusa",
  usage: Usage,
): ParseResult {
  if (!usage.known) {
    return { ok: true, format, filaments, usageKnown: false, warnings };
  }
  const withUsage = filaments.map((filament) => {
    const info = usage.byIndex.get(filament.index);
    if (!info) {
      return { ...filament, used: false, usedGrams: null, plates: [] };
    }
    return { ...filament, used: info.used, usedGrams: info.grams, plates: info.plates };
  });
  return { ok: true, format, filaments: withUsage, usageKnown: true, warnings };
}

function parseSliceInfo(xml: string): { index: number; used: boolean; grams: number | null; plates: number[] }[] {
  const plates = xml.split(/<plate\b/i).slice(1);
  const combined = new Map<number, { index: number; used: boolean; grams: number | null; plates: number[] }>();
  plates.forEach((plate, plateOffset) => {
    const plateIndex = readPlateIndex(plate) ?? plateOffset + 1;
    for (const tag of plate.matchAll(/<filament\b[^>]*\/?>/gi)) {
      const attrs = parseAttrs(tag[0]);
      const index = Number.parseInt(attrs.id ?? "", 10);
      if (!Number.isFinite(index) || index <= 0) continue;
      const grams = readNumber(attrs.used_g);
      const meters = readNumber(attrs.used_m);
      const used =
        (grams != null && grams > 0) ||
        (meters != null && meters > 0) ||
        isTruthyFlag(attrs.used_for_object) ||
        isTruthyFlag(attrs.used_for_support);
      const current = combined.get(index) ?? { index, used: false, grams: null, plates: [] };
      current.used = current.used || used;
      if (grams != null) current.grams = (current.grams ?? 0) + grams;
      if (used && !current.plates.includes(plateIndex)) current.plates.push(plateIndex);
      combined.set(index, current);
    }
  });
  return [...combined.values()];
}

function parseExtruders(xml: string): Set<number> {
  const used = new Set<number>();
  for (const tag of xml.matchAll(/<metadata\b[^>]*\/?>/gi)) {
    const attrs = parseAttrs(tag[0]);
    if ((attrs.key ?? "").toLowerCase() !== "extruder") continue;
    for (const part of (attrs.value ?? "").split(/[^0-9]+/)) {
      const index = Number.parseInt(part, 10);
      if (index > 0) used.add(index);
    }
  }
  return used;
}

function parsePrusa(text: string): ParseResult {
  const ini = parseIni(stripBom(text));
  const colours = splitList(ini.get("filament_colour") ?? ini.get("extruder_colour") ?? "");
  const types = splitList(ini.get("filament_type") ?? "");
  const vendors = splitList(ini.get("filament_vendor") ?? "");
  const settingsIds = splitList(ini.get("filament_settings_id") ?? "");
  const count = Math.max(colours.length, types.length, vendors.length, settingsIds.length);
  if (count === 0 || colours.every((color) => !color.trim())) {
    return {
      ok: false,
      message: "This looks like a PrusaSlicer project, but it has no filament colors.",
    };
  }
  const warnings: string[] = [];
  const filaments: ParsedFilament[] = [];
  for (let index = 0; index < count; index += 1) {
    const rawColor = colours[index] ?? "";
    const hex = rawColor.trim() ? normalizeHex(rawColor) : null;
    if (rawColor.trim() && !hex) {
      warnings.push(`Slot ${index + 1} has a color value that isn't a hex code (${rawColor.trim()}).`);
    }
    if (!hex) continue;
    filaments.push({
      index: index + 1,
      hex,
      type: clean(types[index]),
      vendor: clean(vendors[index]),
      settingsId: clean(settingsIds[index]),
      filamentId: null,
      isSupport: false,
      used: null,
      usedGrams: null,
      plates: [],
    });
  }
  if (filaments.length === 0) {
    return { ok: false, message: "This looks like a PrusaSlicer project, but it has no usable filament colors." };
  }
  warnings.push("This PrusaSlicer project doesn't say which filaments were used on a plate.");
  return { ok: true, format: "prusa", filaments, usageKnown: false, warnings };
}

function parseIni(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    map.set(line.slice(0, eq).trim().toLowerCase(), line.slice(eq + 1).trim());
  }
  return map;
}

function splitList(value: string): string[] {
  if (!value.trim()) return [];
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of value) {
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === ";" && !quoted) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current.trim());
  return parts;
}

function hasFilamentKeys(value: Record<string, unknown>): boolean {
  return (
    "filament_colour" in value ||
    "filament_type" in value ||
    "filament_vendor" in value ||
    "filament_settings_id" in value ||
    "filament_ids" in value
  );
}

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => (item == null ? "" : String(item)));
  if (typeof value === "string") return [value];
  return [];
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function isTruthyFlag(value: string | undefined): boolean {
  const flag = value?.trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

function readNumber(value: string | undefined): number | null {
  if (value == null || value.trim() === "") return null;
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
}

function readPlateIndex(plateXml: string): number | null {
  const boundary = plateXml.search(/<(?:filament|object)\b/i);
  const head = plateXml.slice(0, boundary === -1 ? plateXml.length : boundary);
  for (const meta of head.matchAll(/<metadata\b[^>]*\/?>/gi)) {
    const attrs = parseAttrs(meta[0]);
    if (attrs.key === "index") {
      const number = Number.parseInt(attrs.value ?? "", 10);
      if (Number.isFinite(number)) return number;
    }
  }
  return null;
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of tag.matchAll(pattern)) {
    attrs[match[1]] = match[2] ?? match[3] ?? "";
  }
  return attrs;
}

function toUsageMap(
  items: { index: number; used: boolean; grams: number | null; plates: number[] }[],
): Map<number, { used: boolean; grams: number | null; plates: number[] }> {
  return new Map(items.map((item) => [item.index, { used: item.used, grams: item.grams, plates: item.plates }]));
}

function findEntry(zip: JSZip, suffixes: string[]): JSZip.JSZipObject | null {
  const names = Object.keys(zip.files);
  for (const suffix of suffixes) {
    const wanted = suffix.toLowerCase().replace(/^\/+/, "");
    const hit = names.find((name) => {
      const normalized = name.toLowerCase().replace(/\\/g, "/").replace(/^\/+/, "");
      return normalized === wanted || normalized.endsWith(`/${wanted}`);
    });
    if (hit && !zip.files[hit].dir) return zip.files[hit];
  }
  return null;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
