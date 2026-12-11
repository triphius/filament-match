import { readFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { describe, expect, test } from "vitest";
import { parse3mf } from "../src/lib/parse3mf";
import { toSourceColor } from "../src/lib/dataset";

const fixturePath = path.join(process.cwd(), "public/samples/sample-project.3mf");

async function zipWith(files: Record<string, string | Uint8Array>): Promise<ArrayBuffer> {
  const zip = new JSZip();
  for (const [name, contents] of Object.entries(files)) zip.file(name, contents);
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("sample Bambu project", () => {
  test("reads used and unused filaments from the fixture", async () => {
    const result = await parse3mf(new Uint8Array(readFileSync(fixturePath)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.format).toBe("bambu");
    expect(result.usageKnown).toBe(true);
    expect(result.plates).toEqual([
      { index: 1, name: "Desk tray" },
      { index: 2, name: "Cable clip" },
    ]);
    expect(result.filaments.map((filament) => [filament.index, filament.hex, filament.used, filament.type])).toEqual([
      [1, "#BF312E", true, "PLA"],
      [2, "#30A45F", true, "PLA"],
      [3, "#9572BF", true, "PLA"],
      [4, "#004B87", false, "PETG"],
    ]);
    expect(result.filaments[0]?.usedGrams).toBeCloseTo(6.3);
    expect(result.filaments[0]?.plates).toEqual([1]);
    expect(result.filaments[2]?.plates).toEqual([2]);
    expect(result.filaments[1]?.vendor).toBe("Polymaker");

    const sources = result.filaments.map((filament) => toSourceColor(filament));
    expect(sources[0]).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Army Red",
      brand: "Polymaker",
      line: "PolyTerra PLA",
      finish: "matte",
      material: "PLA",
      td: 0.3,
      identified: true,
      inLibrary: true,
    });
    expect(sources[1]).toMatchObject({
      title: "Polymaker PolyLite PLA Green",
      line: "PolyLite PLA",
      finish: "basic",
      identified: true,
    });
    expect(sources[2]).toMatchObject({
      title: "Polymaker PolyTerra PLA Matte Lavender Purple",
      identified: true,
    });
    expect(sources[3]).toMatchObject({
      title: "Polymaker PolyLite PETG Blue",
      line: "PolyLite PETG",
      material: "PETG",
      identified: true,
    });
  });
});

describe("Bambu and Orca project settings", () => {
  test("tolerates missing fields and a byte-order mark", async () => {
    const settings = JSON.stringify({
      filament_colour: ["#C12E1F", "not-a-color", ""],
      filament_type: ["PLA"],
      filament_settings_id: ["Generic PLA @BBL A1"],
    });
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": `\uFEFF${settings}`,
        "3D/3dmodel.model": "<model/>",
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usageKnown).toBe(false);
    expect(result.filaments[0]).toMatchObject({ hex: "#C12E1F", type: "PLA", vendor: null, settingsId: "Generic PLA @BBL A1" });
    expect(result.filaments[1]?.hex).toBeNull();
    expect(result.filaments[2]?.hex).toBeNull();
    expect(result.warnings.some((warning) => warning.includes("isn't a hex"))).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("no color"))).toBe(true);
  });

  test("uses plate extruders when the file was not sliced", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": JSON.stringify({
          filament_colour: ["#00AE42", "#000000"],
          filament_vendor: ["Bambu Lab", "Bambu Lab"],
          filament_type: ["PLA", "PLA"],
        }),
        "Metadata/model_settings.config": `
          <config>
            <object id="1"><metadata key="extruder" value="1"/></object>
          </config>`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usageKnown).toBe(true);
    expect(result.plates).toEqual([]);
    expect(result.filaments.map((filament) => filament.used)).toEqual([true, false]);
    expect(result.filaments[0]?.plates).toEqual([]);
  });

  test("rejects project settings that are not JSON", async () => {
    const result = await parse3mf(await zipWith({ "Metadata/project_settings.config": "{not json" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/isn't valid JSON/);
  });

  test("says so when a 3MF has no filament data", async () => {
    const result = await parse3mf(
      await zipWith({
        "[Content_Types].xml": "<Types></Types>",
        "3D/3dmodel.model": "<model/>",
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/no filament data/);
    expect(result.message).toMatch(/OpenSCAD/);
  });
});

describe("PrusaSlicer projects", () => {
  test("reads semicolon-separated colors from the config ini", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/Slic3r_PE.config": `
# generated by PrusaSlicer 2.9.0
filament_colour = #C12E1F;#00AE42
filament_type = PLA;PLA
filament_vendor = "Prusa Polymers";Generic
filament_settings_id = "Prusament PLA @MK4";"Generic PLA @MK4"
`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.format).toBe("prusa");
    expect(result.usageKnown).toBe(false);
    expect(result.filaments).toMatchObject([
      { hex: "#C12E1F", vendor: "Prusa Polymers", settingsId: "Prusament PLA @MK4", type: "PLA" },
      { hex: "#00AE42", vendor: "Generic", settingsId: "Generic PLA @MK4" },
    ]);
  });
});

describe("plate names", () => {
  const settings = JSON.stringify({
    filament_colour: ["#BF312E", "#30A45F", "#9572BF"],
    filament_type: ["PLA", "PLA", "PLA"],
    filament_vendor: ["Polymaker", "Polymaker", "Polymaker"],
    filament_settings_id: [
      "PolyTerra PLA @BBL X1C",
      "PolyLite PLA @BBL X1C",
      "PolyTerra PLA @BBL X1C",
    ],
  });

  test("names each plate from plater_name or plate_name and assigns slice usage", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": settings,
        "Metadata/slice_info.config": `
          <config>
            <plate>
              <metadata key="index" value="1"/>
              <filament id="1" type="PLA" color="#BF312E" used_g="2" used_m="1" used_for_object="true"/>
              <filament id="2" type="PLA" color="#30A45F" used_g="1" used_m="0.4" used_for_object="true"/>
            </plate>
            <plate>
              <metadata key="index" value="2"/>
              <filament id="3" type="PLA" color="#9572BF" used_g="0.5" used_m="0.2" used_for_object="true"/>
            </plate>
          </config>`,
        "Metadata/model_settings.config": `
          <config>
            <plate>
              <metadata key="plater_id" value="1"/>
              <metadata key="plater_name" value="Desk tray"/>
            </plate>
            <plate>
              <metadata key="plater_id" value="2"/>
              <metadata key="plater_name" value=""/>
              <metadata key="plate_name" value="Cable clip"/>
            </plate>
          </config>`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plates).toEqual([
      { index: 1, name: "Desk tray" },
      { index: 2, name: "Cable clip" },
    ]);
    expect(result.filaments.map((filament) => filament.plates)).toEqual([[1], [1], [2]]);
  });

  test("falls back to Plate 1 and Plate 2 when the plates are unnamed", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": settings,
        "Metadata/slice_info.config": `
          <config>
            <plate>
              <metadata key="index" value="1"/>
              <filament id="1" used_g="1" used_for_object="true"/>
            </plate>
            <plate>
              <metadata key="index" value="2"/>
              <filament id="2" used_g="1" used_for_object="true"/>
            </plate>
          </config>`,
        "Metadata/model_settings.config": `
          <config>
            <plate>
              <metadata key="plater_id" value="1"/>
              <metadata key="plater_name" value=""/>
            </plate>
            <plate>
              <metadata key="plater_id" value="2"/>
              <metadata key="plate_name" value="  "/>
            </plate>
          </config>`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plates.map((plate) => plate.name)).toEqual(["Plate 1", "Plate 2"]);
    expect(result.filaments[0]?.plates).toEqual([1]);
    expect(result.filaments[1]?.plates).toEqual([2]);
  });

  test("keeps a single plate as one plate instead of a group of names", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": settings,
        "Metadata/slice_info.config": `
          <config>
            <plate>
              <metadata key="index" value="1"/>
              <filament id="1" used_g="1" used_for_object="true"/>
            </plate>
          </config>`,
        "Metadata/model_settings.config": `
          <config>
            <plate>
              <metadata key="plater_id" value="1"/>
              <metadata key="plater_name" value="Solo"/>
            </plate>
          </config>`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plates).toEqual([{ index: 1, name: "Solo" }]);
    expect(result.plates.length).toBe(1);
  });

  test("uses object extruders on each plate when the project was not sliced", async () => {
    const result = await parse3mf(
      await zipWith({
        "Metadata/project_settings.config": settings,
        "Metadata/model_settings.config": `
          <config>
            <object id="10"><metadata key="extruder" value="1"/></object>
            <object id="11"><metadata key="extruder" value="3"/></object>
            <plate>
              <metadata key="plater_id" value="1"/>
              <metadata key="plater_name" value="Left"/>
              <model_instance><metadata key="object_id" value="10"/></model_instance>
            </plate>
            <plate>
              <metadata key="plater_id" value="2"/>
              <metadata key="plater_name" value="Right"/>
              <model_instance><metadata key="object_id" value="11"/></model_instance>
            </plate>
          </config>`,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.usageKnown).toBe(true);
    expect(result.plates.map((plate) => plate.name)).toEqual(["Left", "Right"]);
    expect(result.filaments.map((filament) => [filament.used, filament.plates])).toEqual([
      [true, [1]],
      [false, []],
      [true, [2]],
    ]);
  });
});

test("rejects a file that is not a zip", async () => {
  const result = await parse3mf(new TextEncoder().encode("hello, this is not a 3mf"));
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.message).toMatch(/not a 3MF/);
});
