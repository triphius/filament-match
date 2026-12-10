import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FINISHES = new Set([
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
]);

const MATERIALS = new Set([
  "PLA",
  "PETG",
  "PET",
  "ABS",
  "ASA",
  "TPU",
  "PC",
  "PC-ABS",
  "PC-PBT",
  "PA",
  "PPS",
  "CoPE",
  "PVB",
  "Other",
]);

const HEX = /^#[0-9A-F]{6}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateDataset(data) {
  const errors = [];
  if (!data || typeof data !== "object") {
    return ["Dataset must be an object."];
  }
  if (data.schema_version !== 1) errors.push("schema_version must be 1.");
  if (typeof data.dataset_version !== "string" || !DATE.test(data.dataset_version)) {
    errors.push("dataset_version must be a YYYY-MM-DD date.");
  }
  if (!Array.isArray(data.sources) || data.sources.length === 0) {
    errors.push("sources must be a non-empty array.");
  } else {
    data.sources.forEach((source, index) => {
      if (!source || typeof source.brand !== "string" || !source.brand) {
        errors.push(`sources[${index}].brand is required.`);
      }
      if (typeof source.url !== "string" || !source.url.startsWith("https://")) {
        errors.push(`sources[${index}].url must be an https URL.`);
      }
      if (typeof source.note !== "string" || !source.note) {
        errors.push(`sources[${index}].note is required.`);
      }
    });
  }
  if (!Array.isArray(data.filaments) || data.filaments.length === 0) {
    errors.push("filaments must be a non-empty array.");
    return errors;
  }

  const ids = new Set();
  const tuples = new Set();
  for (const filament of data.filaments) {
    const where = filament && filament.id ? filament.id : "(missing id)";
    if (!filament || typeof filament !== "object") {
      errors.push("A filament entry is not an object.");
      continue;
    }
    for (const key of ["id", "brand", "line", "material", "finish", "name", "hex", "source_url", "last_verified"]) {
      if (typeof filament[key] !== "string" || !filament[key].trim()) {
        errors.push(`${where}: ${key} is required.`);
      }
    }
    if (typeof filament.id === "string") {
      if (ids.has(filament.id)) errors.push(`${filament.id}: duplicate id.`);
      ids.add(filament.id);
    }
    if (typeof filament.hex === "string" && !HEX.test(filament.hex)) {
      errors.push(`${where}: hex must be #RRGGBB in uppercase.`);
    }
    if (!MATERIALS.has(filament.material)) errors.push(`${where}: unknown material ${filament.material}.`);
    if (!FINISHES.has(filament.finish)) errors.push(`${where}: unknown finish ${filament.finish}.`);
    if (!(filament.td === null || (typeof filament.td === "number" && Number.isFinite(filament.td) && filament.td >= 0 && filament.td <= 40))) {
      errors.push(`${where}: td must be null or a number from 0 to 40.`);
    }
    if (!(filament.sku === null || (typeof filament.sku === "string" && filament.sku))) {
      errors.push(`${where}: sku must be null or a non-empty string.`);
    }
    if (typeof filament.source_url === "string" && !filament.source_url.startsWith("https://")) {
      errors.push(`${where}: source_url must be https.`);
    }
    if (typeof filament.last_verified === "string" && !DATE.test(filament.last_verified)) {
      errors.push(`${where}: last_verified must be YYYY-MM-DD.`);
    }
    if (typeof filament.uncertain !== "boolean") errors.push(`${where}: uncertain must be boolean.`);
    if (!(filament.notes === null || typeof filament.notes === "string")) {
      errors.push(`${where}: notes must be a string or null.`);
    }
    if (filament.uncertain === true && !filament.notes) {
      errors.push(`${where}: uncertain filaments need a note explaining why.`);
    }
    const tuple = [filament.brand, filament.line, filament.name, filament.hex].join("|");
    if (tuples.has(tuple)) errors.push(`${where}: duplicate brand, line, name, and hex.`);
    tuples.add(tuple);
  }

  const count = (brand, line) => data.filaments.filter((filament) => filament.brand === brand && filament.line === line).length;
  const expectedBambu = [
    ["PLA Basic", 30],
    ["PLA Matte", 25],
    ["PLA Silk+", 13],
    ["PLA Metal", 5],
  ];
  for (const [line, expected] of expectedBambu) {
    const actual = count("Bambu Lab", line);
    if (actual !== expected) errors.push(`Bambu Lab ${line} should have ${expected} colors, found ${actual}.`);
  }

  const army = data.filaments.filter((filament) => filament.brand === "Polymaker" && filament.name === "Matte Army Red" && filament.hex === "#BF312E");
  if (!army.some((filament) => filament.line === "PolyTerra PLA" && filament.td === 0.3)) {
    errors.push("PolyTerra PLA Matte Army Red #BF312E TD 0.3 is missing.");
  }
  if (!army.some((filament) => filament.line === "Panchroma Matte PLA" && filament.td === 0.3)) {
    errors.push("Panchroma Matte PLA Matte Army Red #BF312E TD 0.3 is missing.");
  }
  const darkRed = data.filaments.find(
    (filament) => filament.brand === "Bambu Lab" && filament.line === "PLA Matte" && filament.name === "Dark Red",
  );
  if (!darkRed || darkRed.hex !== "#BB3D43") {
    errors.push("Bambu PLA Matte Dark Red must be #BB3D43.");
  }
  return errors;
}

function main() {
  const file = process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../data/filaments.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const errors = validateDataset(data);
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(`OK ${data.filaments.length} filaments (${data.dataset_version})`);
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();
