#!/usr/bin/env python3
"""Write the sample Bambu-style 3MF used by the app and the parser tests.

The archive is built here, not taken from a real model, so it can live in the
repo. Colors are published library values: PolyTerra Matte Army Red and
PolyLite PLA Green on the desk tray, PolyTerra Matte Lavender Purple on the
cable clip, and unused PolyLite PETG Blue.
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "samples" / "sample-project.3mf"

PROJECT_SETTINGS = {
    "filament_colour": ["#BF312E", "#30A45F", "#9572BF", "#004B87"],
    "filament_type": ["PLA", "PLA", "PLA", "PETG"],
    "filament_vendor": ["Polymaker", "Polymaker", "Polymaker", "Polymaker"],
    "filament_settings_id": [
        "PolyTerra PLA @BBL X1C 0.4 nozzle",
        "PolyLite PLA @BBL X1C 0.4 nozzle",
        "PolyTerra PLA @BBL X1C 0.4 nozzle",
        "PolyLite PETG @BBL X1C 0.4 nozzle",
    ],
    "filament_ids": ["PM70955", "PA02006", "PM70852", ""],
    "filament_is_support": ["0", "0", "0", "0"],
}

SLICE_INFO = """<?xml version="1.0" encoding="UTF-8"?>
<config>
  <header>
    <header_item key="X-BBL-Client-Type" value="slicer"/>
    <header_item key="X-BBL-Client-Version" value="01.10.02.76"/>
  </header>
  <plate>
    <metadata key="index" value="1"/>
    <metadata key="prediction" value="1840"/>
    <metadata key="weight" value="9.45"/>
    <filament id="1" tray_info_idx="PM70955" type="PLA" color="#BF312E" used_m="2.10" used_g="6.30" used_for_object="true" used_for_support="false"/>
    <filament id="2" tray_info_idx="PA02006" type="PLA" color="#30A45F" used_m="1.05" used_g="3.15" used_for_object="true" used_for_support="false"/>
    <filament id="4" tray_info_idx="" type="PETG" color="#004B87" used_m="0" used_g="0" used_for_object="false" used_for_support="false"/>
  </plate>
  <plate>
    <metadata key="index" value="2"/>
    <metadata key="prediction" value="420"/>
    <metadata key="weight" value="1.20"/>
    <filament id="3" tray_info_idx="PM70852" type="PLA" color="#9572BF" used_m="0.40" used_g="1.20" used_for_object="true" used_for_support="false"/>
  </plate>
</config>
"""

MODEL_SETTINGS = """<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="2">
    <metadata key="name" value="army_red_box"/>
    <metadata key="extruder" value="1"/>
    <part id="3" subtype="normal_part">
      <metadata key="name" value="army_red_box"/>
      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>
    </part>
  </object>
  <object id="4">
    <metadata key="name" value="green_box"/>
    <metadata key="extruder" value="2"/>
  </object>
  <object id="5">
    <metadata key="name" value="lavender_clip"/>
    <metadata key="extruder" value="3"/>
  </object>
  <plate>
    <metadata key="plater_id" value="1"/>
    <metadata key="plater_name" value="Desk tray"/>
    <model_instance>
      <metadata key="object_id" value="2"/>
      <metadata key="instance_id" value="0"/>
    </model_instance>
    <model_instance>
      <metadata key="object_id" value="4"/>
      <metadata key="instance_id" value="0"/>
    </model_instance>
  </plate>
  <plate>
    <metadata key="plater_id" value="2"/>
    <metadata key="plater_name" value="Cable clip"/>
    <model_instance>
      <metadata key="object_id" value="5"/>
      <metadata key="instance_id" value="0"/>
    </model_instance>
  </plate>
</config>
"""

MODEL = """<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Application">Filament Match sample</metadata>
  <resources>
    <object id="2" type="model">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="10" y="0" z="0"/>
          <vertex x="0" y="10" z="0"/>
          <vertex x="0" y="0" z="10"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
          <triangle v1="0" v2="3" v3="1"/>
          <triangle v1="0" v2="2" v3="3"/>
          <triangle v1="1" v2="3" v3="2"/>
        </triangles>
      </mesh>
    </object>
  </resources>
  <build>
    <item objectid="2"/>
  </build>
</model>
"""

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="config" ContentType="text/plain"/>
</Types>
"""

RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
"""


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", RELS)
        archive.writestr("3D/3dmodel.model", MODEL)
        archive.writestr(
            "Metadata/project_settings.config",
            json.dumps(PROJECT_SETTINGS, indent=2) + "\n",
        )
        archive.writestr("Metadata/slice_info.config", SLICE_INFO)
        archive.writestr("Metadata/model_settings.config", MODEL_SETTINGS)
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
