# Filament Match

[![GitHub](https://img.shields.io/badge/github-triphius%2Ffilament--match-181717?logo=github)](https://github.com/triphius/filament-match)
[![Image](https://github.com/triphius/filament-match/actions/workflows/image.yml/badge.svg)](https://github.com/triphius/filament-match/actions/workflows/image.yml)
[![GHCR](https://img.shields.io/badge/ghcr.io-filament--match-2496ED?logo=docker)](https://github.com/triphius/filament-match/pkgs/container/filament-match)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/triphius/filament-match/blob/main/LICENSE)

Filament Match reads the filaments in a 3D-printing project file (`.3mf`) and, for each one, lists the closest colors from other brands. Bambu Lab is the default target. The usual path is a Polymaker spool in a Bambu Studio project, matched to Bambu PLA. The other direction works too: pick a Bambu color and compare it with Polymaker.

Source: https://github.com/triphius/filament-match
Image: `ghcr.io/triphius/filament-match`

You can also skip the file and pick a library color, or type a hex.

## Privacy

Parsing happens in the browser. The 3MF is unzipped locally with JSZip and is never sent to the server. The server stores settings and, only when you turn a source on, fetched color tables. It does not upload the project file and it has no analytics.

Hex values approximate a real spool. ΔE is a guide, not a promise that two prints will look the same. Transmission distance (TD) is separate from color and matters for HueForge.

## Local development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open the URL Vite prints. `npm run build` typechecks and writes `dist/`. `npm run preview` serves that folder. `npm test` runs the parser, ΔE, matching, and dataset tests. `npm run validate` checks `data/filaments.json`.

## Static hosting

`dist/` is a static site. Upload it to any static host. The sample project is at `samples/sample-project.3mf`.

## Docker

The published image is `ghcr.io/triphius/filament-match`. A small Node server on port 8080 serves the site, keeps settings in `/data`, and proxies Spoolman. It runs as UID 568. The root filesystem can be read-only. `/tmp` is a tmpfs and `/data` is the writable volume.

Pull a release, or `latest` from the main branch:

```bash
docker pull ghcr.io/triphius/filament-match:latest
docker pull ghcr.io/triphius/filament-match:v0.5.1
```

Run it:

```bash
docker run -d --name filament-match \
  --user 568:568 \
  --read-only --tmpfs /tmp:mode=1777,size=64m \
  -v /mnt/vault-apps/filament-match:/data \
  -p 30333:8080 \
  --restart unless-stopped \
  ghcr.io/triphius/filament-match:latest
```

Open `http://localhost:30333`. To update, pull the tag again and recreate the container. To stay on one release, use `:v0.5.1` instead of `:latest`.

v0.5 adds a `/data` volume. Create it before upgrading from v0.4, or the container cannot store settings. The compose file uses `/mnt/vault-apps/filament-match`; on TrueNAS an ixVolume can replace that host path. The root filesystem stays read-only. `/tmp` is a tmpfs and `/data` is the only persistent writable path. The process runs as UID 568.

The same service is in `deploy/truenas/compose.yaml`:

```bash
docker compose -f deploy/truenas/compose.yaml up -d
docker compose -f deploy/truenas/compose.yaml pull
docker compose -f deploy/truenas/compose.yaml up -d
```

To build from this repo instead of pulling the image, `docker compose up --build` in the repository root serves it at `http://localhost:8080`.

### TrueNAS SCALE

1. Open **Apps**.
2. Open **Discover Apps**.
3. Open **Custom App**, then choose **Install via YAML**.
4. Paste [`deploy/truenas/compose.yaml`](deploy/truenas/compose.yaml). The host port is `30333`. If that port is already in use, change the number on the left of `30333:8080` before you install.
5. Install the app.
6. Open `http://<nas-ip>:30333`.

The container runs as the apps user, `568:568`. To update, open the installed app and choose **Update** so TrueNAS pulls `latest` again. To pin a release, change the image tag in the YAML to `ghcr.io/triphius/filament-match:v0.5.1` and install that version.

## Optional data sources

Settings can turn on two extra catalogs. Both are off by default, so a new install stays offline.

- **Official vendor sources (live)** runs `scripts/update-data` inside the container and stores the result in `/data`. Requests are one at a time, at least 1.25 seconds apart, and a 429 waits for `Retry-After` or an exponential backoff. The bundled file remains if that run fails, and the HTTP status is shown in Settings. A schedule runs once per period.
- **SpoolmanDB** fetches the compiled `filaments.json` from a URL you can change. The default is `https://donkie.github.io/SpoolmanDB/filaments.json`. [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) is MIT, Copyright (c) 2024 Donkie. That license permits use, copying, modification, and redistribution, including a runtime fetch. It requires the copyright notice and the permission notice to stay with any copy or substantial portion. It has no share-alike term. Filament Match does not bundle the database. The notice is shown in Settings and written to `/data/spoolmandb-LICENSE.txt` when a fetch succeeds. Official rows win when the vendor, line, and color name match. A different community hex is shown beside the official one.

Spoolman itself is optional and read-only. Set its base URL, test the connection, and matched colors show an in-stock tag. An API key, if you set one, is stored only in `/data/settings.json` with mode 600 and is never written to logs. **Match against my inventory only** ranks those spools instead of the full catalog.

## Color data updates

`scripts/update-data` reads Bambu Lab's hex-code PDFs on the US store and Polymaker's Hex and TD workbook, then rewrites `data/filaments.json` with stable ids and a sorted diff. A source that fails, or a brand whose count drops by more than 10%, stops the script and keeps the previous file. The image ships that file and does not fetch unless you enable a source in Settings. A failed fetch keeps the last good copy, and the bundled file remains the fallback.

GitHub Actions runs that script every Monday and on demand (`.github/workflows/color-data.yml`). If the file changes, it opens or updates a pull request titled `Color data update YYYY-MM-DD`. Merge the pull request. The image workflow then publishes `latest`. On TrueNAS, open the installed app and choose **Update**.

The workflow can open the pull request only when the repository setting **Allow GitHub Actions to create and approve pull requests** is enabled (Settings → Actions).

## What the parser reads

Bambu Studio and OrcaSlicer store filament info in `Metadata/project_settings.config` (JSON). The parser reads `filament_colour`, `filament_type`, `filament_settings_id`, `filament_vendor`, and `filament_ids` when those arrays exist, plus a per-slot name when the file has one (`filament_name`, `default_filament_colour`, a slice-info filament name, or a `filament_ids` value that is already a color name or a known SKU). Missing entries are left blank. A slot with no usable hex is reported in the page instead of being invented.

A color name is the brand, line, and color together, such as Polymaker PolyTerra PLA Matte Army Red. If the file does not name the color, the hex is matched to `data/filaments.json` within the vendor and line when those are known. An exact hex, or one under ΔE 1, is labeled as the identified color. Anything farther away stays as the hex, with a separate "closest known" note that does not claim the color.

Which slots were actually printed comes from `Metadata/slice_info.config` when a filament has used length or weight. If the project was not sliced, each plate's objects and their extruder assignments in `Metadata/model_settings.config` are used instead. Plate titles come from `plater_name` or `plate_name` on the `<plate>` entries. Missing names become Plate 1, Plate 2, and so on. Two or more plates are grouped under those titles. A single plate is not grouped. Filaments that no plate uses are listed under Unused in project. If neither file says which filaments were used, every defined color is shown together.

PrusaSlicer projects are read from `Metadata/Slic3r_PE.config` or `Metadata/Prusa_Slicer.config` (`filament_colour` and the related ini keys). Those files do not say which colors were used on the plate.

A 3MF that only contains a mesh, such as a generic or OpenSCAD export, gets a plain message that there is no filament data.

## How matching works

Each hex is converted from sRGB to CIE L\*a\*b\* (D65, 2° observer) and compared with CIEDE2000. For each source filament the page shows the top matches per selected brand (default 3).

| ΔE | Label |
| --- | --- |
| under 2 | Near-identical |
| 2 up to 5 | Close |
| 5 up to 10 | Noticeable |
| above 10 | Rough |

Exactly 2 is Close, exactly 5 and exactly 10 are Noticeable.

The material filter defaults to the same polymer (PLA stays with PLA). The finish filter defaults to the same finish, so matte is compared with matte. "Any finish, prefer the same" still shows other finishes, but a different finish is sorted a bit further down. The number you see is the real ΔE.

The same published hex under another product line is grouped into one row, with the other names listed underneath, so a refill and a spool of the same color do not take two of the three slots.

TD is shown when the dataset has it. A gap of at least 0.3 mm and at least 30% is called out, because a close color with a different TD can still fail a HueForge print.

## Data

`data/filaments.json` is the dataset the app loads. It is kept separate from the UI so color updates can be pull requests.

`schema_version` is `1`. Each filament has:

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Stable slug, unique in the file |
| `brand` | yes | `Bambu Lab` or `Polymaker` today |
| `line` | yes | Product line, such as `PLA Matte` or `PolyTerra PLA` |
| `material` | yes | Polymer family. One of `PLA`, `PETG`, `PET`, `ABS`, `ASA`, `TPU`, `PC`, `PC-ABS`, `PC-PBT`, `PA`, `PPS`, `CoPE`, `PVB`, `Other` |
| `finish` | yes | Surface. One of `basic`, `standard`, `matte`, `silk`, `metallic`, `satin`, `translucent`, `neon`, `galaxy`, `glow`, `marble`, `starlight`, `celestial`, `special` |
| `name` | yes | Color name as published |
| `hex` | yes | `#RRGGBB`, uppercase |
| `td` | no | Transmission distance in millimeters, or `null` |
| `sku` | no | One published SKU, or `null` |
| `source_url` | yes | Page the value was taken from |
| `last_verified` | yes | `YYYY-MM-DD` |
| `uncertain` | yes | `true` when the published cell had to be repaired |
| `notes` | no | Why a value is uncertain, or other context. Required when `uncertain` is true |

`basic` is a standard PLA surface (Bambu PLA Basic, PolyLite PLA, and similar). `standard` is an unspecified surface on other materials. `Other` is used for support, dissolve, and castable lines, and for a product name that does not name a polymer.

Do not invent a hex. If a store lists a colorway and the official table has no hex, leave it out.

### Where the seed came from

Bambu Lab values were transcribed on 2026-12-10 from the Hex Code PDFs linked on the US store pages:

- [PLA Basic](https://us.store.bambulab.com/products/pla-basic-filament) — 30 colors in the PDF
- [PLA Matte](https://us.store.bambulab.com/products/pla-matte) — 25 colors. Charcoal is published as `#000000`
- [PLA Silk+](https://us.store.bambulab.com/products/pla-silk-upgrade) — 13 colors. The older PLA Silk line is not a separate table on that page
- [PLA Metal](https://us.store.bambulab.com/products/pla-metal) — 5 colors

The store can list more colorways than the PDF. Only colors with a published hex are included. Bambu does not publish TD for these lines. The curated rows live in `data/sources/bambu-lab.json`.

Polymaker values come from the [Hex Codes and Transmission Distances](https://wiki.polymaker.com/polymaker-products/more-about-our-products/hex-codes-and-transmission-distances) workbook (`Hex and TD Info.xlsx`). Rows with one hex are kept. Gradients and dual-color cells with several hexes are omitted, because one swatch cannot represent them. PolyTerra and Panchroma rows are both kept when the sheet lists both. `scripts/build-dataset.py` downloads the workbook and rebuilds `data/filaments.json`. One Panchroma PLA cell was stored as `#’777E71`; it is normalized to `#777E71` and marked `uncertain`.

Checked anchors: Polymaker Matte Army Red is `#BF312E` with TD `0.3` (PolyTerra PLA and Panchroma Matte PLA). Bambu PLA Matte Dark Red is `#BB3D43`.

### Contributing a color

1. Add the object to `data/filaments.json`, or add a Bambu color to `data/sources/bambu-lab.json` and run `python3 scripts/build-dataset.py`.
2. Use a hex you can point at. Set `source_url` and `last_verified`. Set `uncertain` and `notes` if the source is ambiguous.
3. Run `npm run validate` and `npm test`.

Re-running `scripts/build-dataset.py` replaces Polymaker rows from the workbook and Bambu rows from the seed. Put a one-off Polymaker correction in that script if it should survive a refresh. `npm run dataset` is the same command and needs network access to Polymaker's workbook.

## Tests

- `tests/color.test.ts` checks CIEDE2000 against the Sharma, Wu, and Dalal (2005) reference pairs, and checks sRGB to Lab for white, black, and red.
- `tests/parse3mf.test.ts` reads `public/samples/sample-project.3mf`, a small Bambu-style project built by `scripts/build-fixture.py`, plus missing fields, an unsliced project, a Prusa ini, and a file with no filament data.
- `tests/match.test.ts` checks that PolyTerra Matte Army Red ranks Bambu PLA Matte Dark Red first among same-finish PLA matches.
- `tests/validate.test.ts` runs the dataset validator.

## Seed inventory

814 colors: 73 Bambu Lab, 741 Polymaker.

| Brand | Line | Colors |
| --- | --- | ---: |
| Bambu Lab | PLA Basic | 30 |
| Bambu Lab | PLA Matte | 25 |
| Bambu Lab | PLA Metal | 5 |
| Bambu Lab | PLA Silk+ | 13 |
| Polymaker | Draft PLA | 1 |
| Polymaker | Fiberon ASA-CF08 | 6 |
| Polymaker | Fiberon PA12-CF10 | 2 |
| Polymaker | Fiberon PA6-CF20 | 1 |
| Polymaker | Fiberon PA6-GF25 | 1 |
| Polymaker | Fiberon PA612-CF15 | 1 |
| Polymaker | Fiberon PA612-ESD | 1 |
| Polymaker | Fiberon PET-CF17 | 2 |
| Polymaker | Fiberon PET-GF15 | 6 |
| Polymaker | Fiberon PETG-ESD | 1 |
| Polymaker | Fiberon PETG-rCF08 | 2 |
| Polymaker | Fiberon PPS-CF10 | 1 |
| Polymaker | Fiberon PPS-GF20 | 1 |
| Polymaker | Hedgehog Makes - Galaxy | 1 |
| Polymaker | Matte PLA for Production | 2 |
| Polymaker | Panchroma Celestial PLA | 7 |
| Polymaker | Panchroma CoPE | 27 |
| Polymaker | Panchroma Galaxy PLA | 5 |
| Polymaker | Panchroma Glow PLA | 2 |
| Polymaker | Panchroma Luminous PLA | 5 |
| Polymaker | Panchroma Marble PLA | 5 |
| Polymaker | Panchroma Matte PLA | 38 |
| Polymaker | Panchroma Metallic PLA | 5 |
| Polymaker | Panchroma Neon PLA | 6 |
| Polymaker | Panchroma PLA | 82 |
| Polymaker | Panchroma PLA Refill | 38 |
| Polymaker | Panchroma Satin PLA | 10 |
| Polymaker | Panchroma Silk PLA | 24 |
| Polymaker | Panchroma Starlight PLA | 11 |
| Polymaker | Panchroma Translucent PLA | 5 |
| Polymaker | Panchroma UV Shift PLA | 1 |
| Polymaker | PolyCast | 1 |
| Polymaker | PolyDissolve S1 | 1 |
| Polymaker | PolyDissolve S2 | 1 |
| Polymaker | PolyFlex TPU90 | 6 |
| Polymaker | PolyFlex TPU95 | 9 |
| Polymaker | PolyFlex TPU95-HF | 3 |
| Polymaker | PolyLite ABS | 30 |
| Polymaker | PolyLite ASA | 9 |
| Polymaker | PolyLite CosPLA | 2 |
| Polymaker | PolyLite Glow PLA | 1 |
| Polymaker | PolyLite LW-PLA | 8 |
| Polymaker | PolyLite Luminous PLA | 5 |
| Polymaker | PolyLite PC | 4 |
| Polymaker | PolyLite PETG | 33 |
| Polymaker | PolyLite PLA | 41 |
| Polymaker | PolyLite PLA Galaxy | 4 |
| Polymaker | PolyLite PLA Pro | 34 |
| Polymaker | PolyLite PLA Pro - 3D Print General | 1 |
| Polymaker | PolyLite PLA Pro - LM Show | 1 |
| Polymaker | PolyLite PLA Silk | 24 |
| Polymaker | PolyLite PLA Starlight | 8 |
| Polymaker | PolyLite PLA-CF | 1 |
| Polymaker | PolyMax PC | 9 |
| Polymaker | PolyMax PC-FR | 4 |
| Polymaker | PolyMax PETG | 2 |
| Polymaker | PolyMax PETG-ESD | 1 |
| Polymaker | PolyMax PLA | 14 |
| Polymaker | PolyMide CoPA | 3 |
| Polymaker | PolyMide PA12-CF | 1 |
| Polymaker | PolyMide PA6-CF | 1 |
| Polymaker | PolyMide PA6-GF | 1 |
| Polymaker | PolyMide PA612-CF | 1 |
| Polymaker | PolySmooth | 14 |
| Polymaker | PolySonic PLA | 10 |
| Polymaker | PolySupport | 1 |
| Polymaker | PolySupport for PA12 | 1 |
| Polymaker | PolyTerra PLA | 38 |
| Polymaker | PolyTerra PLA Marble | 5 |
| Polymaker | PolyTerra PLA+ | 10 |
| Polymaker | Polymaker ASA | 26 |
| Polymaker | Polymaker HT-PLA | 10 |
| Polymaker | Polymaker HT-PLA-GF | 9 |
| Polymaker | Polymaker PC-ABS | 4 |
| Polymaker | Polymaker PC-PBT | 5 |
| Polymaker | Polymaker PETG | 20 |
| Polymaker | Polymaker PLA Pro | 23 |
| Polymaker | Wood PLA | 1 |
