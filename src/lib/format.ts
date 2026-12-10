import type { Closeness } from "./types";

export function closeness(deltaE: number): Closeness {
  if (deltaE < 2) return { id: "near", label: "Near-identical" };
  if (deltaE < 5) return { id: "close", label: "Close" };
  if (deltaE <= 10) return { id: "notice", label: "Noticeable" };
  return { id: "rough", label: "Rough" };
}

export function formatDelta(deltaE: number): string {
  if (deltaE < 0.005) return "0.00";
  return deltaE.toFixed(2);
}

export function formatTd(td: number): string {
  if (Number.isInteger(td)) return String(td);
  return String(Math.round(td * 100) / 100);
}

export function tdMismatch(source: number, match: number): boolean {
  const diff = Math.abs(source - match);
  const scale = Math.max(source, match, 0.1);
  return diff >= 0.3 && diff / scale >= 0.3;
}

export function tdNote(sourceTd: number | null, matchTd: number | null, mismatch: boolean): string | null {
  if (sourceTd == null && matchTd == null) return null;
  if (sourceTd == null && matchTd != null) {
    return `TD ${formatTd(matchTd)} for this match. The source filament has no published TD.`;
  }
  if (sourceTd != null && matchTd == null) {
    return `Source TD ${formatTd(sourceTd)}. This match has no published TD.`;
  }
  if (sourceTd == null || matchTd == null) return null;
  if (mismatch) {
    return `TD ${formatTd(sourceTd)} vs ${formatTd(matchTd)}. A TD mismatch matters for HueForge prints.`;
  }
  return `TD ${formatTd(sourceTd)} vs ${formatTd(matchTd)}.`;
}

export function formatGrams(grams: number): string {
  if (grams >= 10) return grams.toFixed(0);
  if (grams >= 1) return grams.toFixed(1);
  return grams.toFixed(2);
}

const MATERIAL_PREFIXES: [string, string][] = [
  ["PLA", "PLA"],
  ["PETG", "PETG"],
  ["ABS", "ABS"],
  ["ASA", "ASA"],
  ["TPU", "TPU"],
  ["PC", "PC"],
  ["PA", "PA"],
  ["PVA", "PVA"],
  ["HIPS", "HIPS"],
  ["PP", "PP"],
];

export function normalizeMaterial(type: string | null): string | null {
  if (!type) return null;
  const cleaned = type.trim().toUpperCase();
  if (!cleaned) return null;
  for (const [prefix, material] of MATERIAL_PREFIXES) {
    if (cleaned === prefix || cleaned.startsWith(`${prefix}-`) || cleaned.startsWith(`${prefix} `)) {
      return material;
    }
  }
  return cleaned;
}

export function canonicalBrand(vendor: string | null, settingsId: string | null): string | null {
  // @BBL in a Bambu Studio profile is the printer, not the filament brand.
  if (vendor?.trim()) return namedBrand(vendor) ?? vendor.trim();
  return namedBrand(profileLabel(settingsId));
}

function namedBrand(text: string | null): string | null {
  if (!text) return null;
  const blob = text.toLowerCase();
  if (blob.includes("bambu")) return "Bambu Lab";
  if (/polymaker|polyterra|polylite|panchroma|polymax|polyflex|polysmooth|polymide|fiberon/.test(blob)) {
    return "Polymaker";
  }
  return null;
}

export function guessFinish(settingsId: string | null): string | null {
  if (!settingsId) return null;
  const text = settingsId.toLowerCase();
  if (text.includes("silk")) return "silk";
  if (text.includes("matte") || text.includes("polyterra")) return "matte";
  if (text.includes("metal")) return "metallic";
  if (text.includes("satin") || text.includes("pla+")) return "satin";
  if (text.includes("basic") || text.includes("polylite pla")) return "basic";
  return null;
}

export function profileLabel(settingsId: string | null): string | null {
  if (!settingsId) return null;
  const label = settingsId.split("@")[0]?.trim();
  return label || settingsId.trim();
}
