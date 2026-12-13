import { useEffect, useMemo, useState } from "react";
import { planUpdate, settingsEqual, type SettingsDraft } from "./lib/settings-draft";
import { normalizeHex } from "./lib/color";
import {
  brands,
  dataset,
  filamentLabel,
  filaments,
  finishes,
  materials,
  sourceFromFilament,
  sourceFromHex,
  toSourceColor,
} from "./lib/dataset";
import { formatDelta, formatGrams, formatTd, tdNote } from "./lib/format";
import { groupSources } from "./lib/groups";
import { rankMatches } from "./lib/match";
import { parse3mf } from "./lib/parse3mf";
import type { Filament, MatchFilters, ParsedPlate, RankedMatch, SourceColor } from "./lib/types";
import { matchInventory, mergeCatalogs, normalizeCommunity, type CatalogFilament, type SpoolRecord } from "./lib/catalog";
import { APP_VERSION } from "./version";

type Theme = "light" | "dark";
type Mode = "file" | "manual" | "colors" | "settings";
type FileState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      filename: string;
      usageKnown: boolean;
      warnings: string[];
      plates: ParsedPlate[];
      sources: SourceColor[];
    };

const INITIAL_FILTERS: MatchFilters = {
  brands: ["Bambu Lab"],
  topN: 3,
  material: "same",
  finish: "same",
  includeMulticolor: false,
};

export function App() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const [mode, setMode] = useState<Mode>("file");
  const [fileState, setFileState] = useState<FileState>({ status: "idle" });
  const [manualSource, setManualSource] = useState<SourceColor | null>(null);
  const [filters, setFilters] = useState<MatchFilters>(INITIAL_FILTERS);
  const [inventory, setInventory] = useState<SpoolRecord[]>([]);
  const [inventoryOnly, setInventoryOnly] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [liveOfficial, setLiveOfficial] = useState<Filament[] | null>(null);
  const [community, setCommunity] = useState<Filament[] | null>(null);
  const catalog = useMemo(
    () => mergeCatalogs({ bundled: filaments, officialLive: liveOfficial, community }),
    [liveOfficial, community],
  );

  async function loadCatalogs() {
    const [officialResponse, communityResponse] = await Promise.all([
      fetch("/api/catalog/official"),
      fetch("/api/catalog/community"),
    ]);
    if (officialResponse.ok) {
      const body = await officialResponse.json();
      setLiveOfficial(Array.isArray(body.filaments) && body.filaments.length > 0 ? body.filaments : null);
    }
    if (communityResponse.ok) {
      const body = await communityResponse.json();
      setCommunity(Array.isArray(body.filaments) && body.filaments.length > 0 ? normalizeCommunity(body.filaments) : null);
    }
  }

  function go(next: Mode) {
    if (mode === "settings" && next !== "settings" && settingsDirty && !window.confirm("Settings have unsaved changes. Leave without saving?")) {
      return;
    }
    setMode(next);
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/settings");
        if (!response.ok || cancelled) return;
        const body = await response.json();
        setInventoryOnly(Boolean(body.inventoryOnly));
        await loadCatalogs();
        if (body.spoolmanUrl) {
          const inventoryResponse = await fetch("/api/spoolman/inventory");
          const inventoryBody = await inventoryResponse.json();
          if (!cancelled) setInventory(inventoryBody.spools ?? []);
        }
      } catch {
        // The dev server has no settings API. The bundled catalog still works.
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const fileSources = fileState.status === "ready" ? fileState.sources : [];
  const targetNote =
    mode === "file" &&
    fileSources.length > 0 &&
    fileSources.every((source) => source.brand === "Bambu Lab") &&
    filters.brands.length === 1 &&
    filters.brands[0] === "Polymaker";

  function applyTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#141414" : "#f5f5f5");
    localStorage.setItem("filament-match-theme", next);
    setTheme(next);
  }

  async function loadBuffer(buffer: ArrayBuffer | Uint8Array, filename: string) {
    const result = await parse3mf(buffer);
    if (!result.ok) {
      setFileState({ status: "error", message: result.message });
      return;
    }
    const parsedSources = result.filaments.flatMap((filament) => {
      const source = toSourceColor(filament);
      return source ? [source] : [];
    });
    setFileState({
      status: "ready",
      filename,
      usageKnown: result.usageKnown,
      warnings: result.warnings,
      plates: result.plates,
      sources: parsedSources,
    });
    setFilters((current) => ({ ...current, brands: targetsFor(parsedSources) }));
    setMode("file");
  }

  async function loadFile(file: File) {
    if (!file.name.toLowerCase().endsWith(".3mf")) {
      setFileState({ status: "error", message: "Choose a .3mf project file." });
      return;
    }
    await loadBuffer(await file.arrayBuffer(), file.name);
  }

  async function loadSample() {
    const response = await fetch("/samples/sample-project.3mf");
    if (!response.ok) {
      setFileState({ status: "error", message: "The sample project could not be loaded." });
      return;
    }
    await loadBuffer(await response.arrayBuffer(), "sample-project.3mf");
  }

  return (
    <div
      className="shell"
      onDragOver={(event) => {
        if (mode === "file") event.preventDefault();
      }}
      onDrop={(event) => {
        if (mode !== "file") return;
        event.preventDefault();
        const file = event.dataTransfer.files[0];
        if (file) void loadFile(file);
      }}
    >
      <aside className="sider">
        <div className="brand">
          <Logo />
          <span>Filament Match</span>
        </div>
        <nav aria-label="Pages">
          <button type="button" aria-current={mode === "file" ? "page" : undefined} onClick={() => go("file")}>
            Project
          </button>
          <button type="button" aria-current={mode === "manual" ? "page" : undefined} onClick={() => go("manual")}>
            Enter a color
          </button>
          <button type="button" aria-current={mode === "colors" ? "page" : undefined} onClick={() => go("colors")}>
            Colors
          </button>
          <button type="button" aria-current={mode === "settings" ? "page" : undefined} onClick={() => go("settings")}>
            Settings
          </button>
        </nav>
        <div className="sider-foot">
          <span>v{APP_VERSION}</span>
          <button
            type="button"
            className="text-btn"
            onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1>{mode === "file" ? "Project" : mode === "colors" ? "Colors" : mode === "settings" ? "Settings" : "Enter a color"}</h1>
          <HelpButton />
          <p className="privacy">Files stay in this browser. Nothing is uploaded.</p>
        </header>

        {mode === "manual" ? (
          <>
            <ManualPanel
              catalog={catalog}
              onSource={(source) => {
                setManualSource(source);
                setFilters((current) => ({ ...current, brands: targetsFor(source ? [source] : []) }));
              }}
            />
            {manualSource && (
              <Toolbar
                state={{ status: "idle" }}
                filters={filters}
                onChange={setFilters}
                onFile={loadFile}
                onSample={loadSample}
                targetNote={false}
                hideFile
              />
            )}
            {manualSource && (
              <ResultsTable
                groups={[{ key: "manual", title: null, note: null, sources: [manualSource] }]}
                filters={filters}
                usageKnown={false}
                inventory={inventory}
                inventoryOnly={inventoryOnly}
                catalog={catalog}
              />
            )}
          </>
        ) : mode === "colors" ? (
          <ColorsPage filters={filters} onChange={setFilters} inventory={inventory} inventoryOnly={inventoryOnly} catalog={catalog} />
        ) : mode === "settings" ? (
          <SettingsPage
            onSaved={(body) => setInventoryOnly(Boolean(body.inventoryOnly))}
            onInventory={setInventory}
            onDirty={setSettingsDirty}
            onCatalog={() => void loadCatalogs()}
          />
        ) : (
          <>
            <Toolbar
              state={fileState}
              filters={filters}
              onChange={setFilters}
              onFile={loadFile}
              onSample={loadSample}
              targetNote={targetNote}
            />
            {fileState.status === "error" && (
              <p className="error" role="alert">
                {fileState.message}
              </p>
            )}
            {fileState.status === "ready" && (
              <FileResults
                state={fileState}
                filters={filters}
                inventory={inventory}
                inventoryOnly={inventoryOnly}
                catalog={catalog}
              />
            )}
            {fileState.status !== "ready" && fileState.status !== "error" && (
              <p className="empty">Drop a .3mf here, or use Upload.</p>
            )}
          </>
        )}

        <footer className="foot">
          ΔE compares published hex values, not a physical spool. TD is separate and matters for HueForge. Color data{" "}
          {dataset.dataset_version} · {catalog.length} filaments.
        </footer>
      </div>
    </div>
  );
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="4" fill="#1677ff" />
      <path d="M7 8h10v2.2a5 5 0 0 1-10 0V8zm0 5.8V16h10v-2.2" fill="none" stroke="#fff" strokeWidth="1.6" />
      <path d="M8 8h8" stroke="#fff" strokeWidth="1.6" />
    </svg>
  );
}

function HelpButton() {
  return (
    <details className="help">
      <summary aria-label="How matching works">?</summary>
      <div className="popover" role="note">
        <p>
          Published hex values only approximate a real spool. Lighting, finish, and batch variation all change what you
          see. ΔE is a guide to how far apart two hex values are, not a guarantee the prints will match. TD
          (transmission distance) is separate from color: a small ΔE with a mismatched TD can still look wrong in a
          HueForge print.
        </p>
        <p>
          Under 2 ΔE is near-identical, 2–5 is close, 5–10 is noticeable, and above 10 is rough. Exactly 2 is close;
          exactly 5 and exactly 10 are noticeable.
        </p>
        <p>
          Some official tables publish the same hex for more than one color, including several whites as #FFFFFF and
          Bambu PLA Matte Charcoal as #000000. ΔE cannot tell those apart.
        </p>
        <p>The 3MF is read in this browser. It is not uploaded.</p>
      </div>
    </details>
  );
}

function targetsFor(sources: SourceColor[]): string[] {
  const relevant = sources.some((source) => source.used) ? sources.filter((source) => source.used) : sources;
  const present = new Set(relevant.map((source) => source.brand).filter((brand): brand is string => Boolean(brand)));
  if (present.size === 1 && present.has("Bambu Lab")) return ["Polymaker"];
  return ["Bambu Lab"];
}

function Toolbar({
  state,
  filters,
  onChange,
  onFile,
  onSample,
  targetNote,
  hideFile = false,
}: {
  state: FileState;
  filters: MatchFilters;
  onChange: (filters: MatchFilters) => void;
  onFile: (file: File) => Promise<void>;
  onSample: () => Promise<void>;
  targetNote: boolean;
  hideFile?: boolean;
}) {
  function toggleBrand(brand: string) {
    const next = filters.brands.includes(brand)
      ? filters.brands.filter((item) => item !== brand)
      : [...filters.brands, brand];
    onChange({ ...filters, brands: next });
  }

  const brandLabel = filters.brands.length === 0 ? "No brands" : filters.brands.join(", ");

  return (
    <div className="toolbar">
      {!hideFile && (
        <>
          <label className="upload">
            Upload .3mf
            <input
              type="file"
              accept=".3mf,application/vnd.ms-package.3dmanufacturing-3dmodel+xml"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void onFile(file);
              }}
            />
          </label>
          <button type="button" className="btn" onClick={() => void onSample()}>
            Sample
          </button>
          {state.status === "ready" && (
            <span className="file-chip">
              {state.filename}
              <span>
                {state.sources.length} filament{state.sources.length === 1 ? "" : "s"}
              </span>
            </span>
          )}
        </>
      )}
      <details className="menu">
        <summary>Brands: {brandLabel}</summary>
        <div className="menu-panel">
          {brands.map((brand) => (
            <label key={brand}>
              <input type="checkbox" checked={filters.brands.includes(brand)} onChange={() => toggleBrand(brand)} />
              {brand}
            </label>
          ))}
        </div>
      </details>
      <label className="field">
        Material
        <select
          value={filters.material}
          onChange={(event) => onChange({ ...filters, material: event.target.value as MatchFilters["material"] })}
        >
          <option value="same">Same</option>
          <option value="any">Any</option>
          {materials.map((material) => (
            <option key={material} value={material}>
              {material}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Finish
        <select
          value={filters.finish}
          onChange={(event) => onChange({ ...filters, finish: event.target.value as MatchFilters["finish"] })}
        >
          <option value="same">Same</option>
          <option value="any">Any, prefer same</option>
          {finishes.map((finish) => (
            <option key={finish} value={finish}>
              {finish}
            </option>
          ))}
        </select>
      </label>
      <label className="checks">
        <input
          type="checkbox"
          checked={filters.includeMulticolor}
          onChange={(event) => onChange({ ...filters, includeMulticolor: event.target.checked })}
        />
        Multi-color
      </label>
      <label className="field">
        Per brand
        <select value={filters.topN} onChange={(event) => onChange({ ...filters, topN: Number(event.target.value) })}>
          {[1, 2, 3, 5, 8].map((count) => (
            <option key={count} value={count}>
              Top {count}
            </option>
          ))}
        </select>
      </label>
      {targetNote && <span className="note">These filaments are already Bambu Lab, so the matches start with Polymaker.</span>}
    </div>
  );
}

function FileResults({
  state,
  filters,
  inventory,
  inventoryOnly,
  catalog,
}: {
  state: Extract<FileState, { status: "ready" }>;
  filters: MatchFilters;
  inventory: SpoolRecord[];
  inventoryOnly: boolean;
  catalog: Filament[];
}) {
  const groups = groupSources(state);
  return (
    <>
      {state.warnings.length > 0 && (
        <ul className="warnings">
          {state.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {!state.usageKnown && (
        <p className="note">
          This file doesn't say which filaments were used on a plate, so every color in the project is listed together.
        </p>
      )}
      <ResultsTable groups={groups} filters={filters} usageKnown={state.usageKnown} inventory={inventory} inventoryOnly={inventoryOnly} catalog={catalog} />
    </>
  );
}

function ResultsTable({
  groups,
  filters,
  usageKnown,
  inventory = [],
  inventoryOnly = false,
  catalog = filaments,
}: {
  groups: ReturnType<typeof groupSources>;
  filters: MatchFilters;
  usageKnown: boolean;
  inventory?: SpoolRecord[];
  inventoryOnly?: boolean;
  catalog?: Filament[];
}) {
  const emptyUsed = usageKnown && groups.some((group) => group.key === "used" && group.sources.length === 0);
  return (
    <div className="table-wrap">
      <table className="grid">
        <thead>
          <tr>
            <th className="col-expand" aria-label="Expand" />
            <th>Slot</th>
            <th className="col-swatch" aria-label="Color" />
            <th>Source</th>
            <th>Material</th>
            <th className="col-num">g</th>
            <th>Best match</th>
            <th>ΔE</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <GroupRows key={group.key} group={group} filters={filters} inventory={inventory} inventoryOnly={inventoryOnly} catalog={catalog} />
          ))}
        </tbody>
      </table>
      {emptyUsed && <p className="note">No filament in this file is marked as used.</p>}
    </div>
  );
}

function GroupRows({
  group,
  filters,
  inventory,
  inventoryOnly,
  catalog,
}: {
  group: ReturnType<typeof groupSources>[number];
  filters: MatchFilters;
  inventory: SpoolRecord[];
  inventoryOnly: boolean;
  catalog: Filament[];
}) {
  return (
    <>
      {group.title && (
        <tr className="group-row">
          <td colSpan={8}>
            {group.title}
            {group.note && <span className="group-note">{group.note}</span>}
          </td>
        </tr>
      )}
      {group.sources.length === 0 && group.title && group.key !== "unused" && (
        <tr>
          <td colSpan={8} className="muted">
            No filament used on this plate.
          </td>
        </tr>
      )}
      {group.sources.map((source) => (
        <ResultRows key={`${group.key}-${source.key}`} source={source} filters={filters} inventory={inventory} inventoryOnly={inventoryOnly} catalog={catalog} />
      ))}
    </>
  );
}

function ResultRows({
  source,
  filters,
  inventory,
  inventoryOnly,
  catalog,
}: {
  source: SourceColor;
  filters: MatchFilters;
  inventory: SpoolRecord[];
  inventoryOnly: boolean;
  catalog: Filament[];
}) {
  const [open, setOpen] = useState(false);
  const candidates = useMemo(() => {
    if (!inventoryOnly) return catalog;
    return inventory
      .filter((spool) => spool.hex)
      .map((spool) => ({
        id: `spool-${spool.id}`,
        brand: spool.vendor || "Inventory",
        line: "In stock",
        name: spool.name,
        material: source.material ?? "PLA",
        finish: source.finish ?? "basic",
        hex: normalizeHex(spool.hex ?? "") ?? spool.hex,
        td: null,
        sku: null,
        source_url: "http://spoolman.local",
        last_verified: "2026-12-11",
        uncertain: false,
        notes: null,
        multicolor: false,
        discontinued: false,
      }));
  }, [catalog, inventory, inventoryOnly, source.material, source.finish]);
  const matchFilters = inventoryOnly ? { ...filters, brands: [...new Set(candidates.map((item) => item.brand))] } : filters;
  const matches = useMemo(() => rankMatches(source, candidates, matchFilters), [source, candidates, matchFilters]);
  const stock = source.brand && source.name ? matchInventory({ brand: source.brand, name: source.name, hex: source.hex }, inventory) : null;
  const primary = matches[0] ?? null;
  const more = matches.slice(1);
  const grams =
    source.used && source.usedGrams != null && source.usedGrams > 0 ? formatGrams(source.usedGrams) : "—";
  const material = [source.material, source.finish, source.isSupport ? "support" : null].filter(Boolean).join(" · ");

  return (
    <>
      <tr>
        <td>
          {more.length > 0 && (
            <button
              type="button"
              className={open ? "expander is-open" : "expander"}
              aria-expanded={open}
              aria-label={open ? "Hide other matches" : "Show other matches"}
              onClick={() => setOpen((current) => !current)}
            >
              ▸
            </button>
          )}
        </td>
        <td className="num">{source.slot ?? "—"}</td>
        <td>
          <span className="swatch" style={{ background: source.hex }} title={source.hex} />
        </td>
        <td>
          <div className="name-line">
            <span className="name">{source.title}</span>
            {source.identified && <span className="tag tag-id">identified</span>}
            {stock && (
              <span className="tag tag-stock" title={`Matched by ${stock.method}`}>
                In stock · {stock.method} · {stock.spoolCount} · {Math.round(stock.remainingGrams)} g
                {stock.locations.length ? ` · ${stock.locations.join(", ")}` : ""}
              </span>
            )}
            {!source.identified && source.closestNote && (
              <span className="tag" title={source.closestNote}>
                closest known
              </span>
            )}
          </div>
          {source.closestNote && <div className="sub">{source.closestNote}</div>}
          {source.material == null && filters.material === "same" && (
            <div className="sub">Material isn't set, so matches aren't limited to one material.</div>
          )}
          {source.finish == null && filters.finish === "same" && (
            <div className="sub">Finish isn't set, so matches aren't limited to one finish.</div>
          )}
        </td>
        <td>{material || "—"}</td>
        <td className="num">{grams}</td>
        <td>
          {filters.brands.length === 0 && <span className="muted">Select a brand</span>}
          {filters.brands.length > 0 && !primary && <span className="muted">No match</span>}
          {primary && (
            <span className="match-cell">
              <span className="swatch" style={{ background: primary.filament.hex ?? "transparent" }} title={primary.filament.hex ?? undefined} />
              <span>
                {filamentLabel(primary.filament)}
                {primary.tdMismatch && (
                  <span className="sub warn">{tdNote(source.td, primary.filament.td, true)}</span>
                )}
              </span>
            </span>
          )}
        </td>
        <td>{primary && <DeltaTag match={primary} />}</td>
      </tr>
      {open &&
        more.map((match) => (
          <tr key={match.filament.id} className="extra">
            <td />
            <td colSpan={5}>
              <ExtraNotes match={match} source={source} />
            </td>
            <td>
              <span className="match-cell">
                <span className="swatch" style={{ background: match.filament.hex ?? "transparent" }} />
                <span>{filamentLabel(match.filament)}</span>
              </span>
            </td>
            <td>
              <DeltaTag match={match} />
            </td>
          </tr>
        ))}
    </>
  );
}

function DeltaTag({ match }: { match: RankedMatch }) {
  return (
    <span className={`delta delta-${match.closeness.id}`}>
      {formatDelta(match.deltaE)} {match.closeness.label.toLowerCase()}
    </span>
  );
}

function ExtraNotes({ match, source }: { match: RankedMatch; source: SourceColor }) {
  const note = tdNote(source.td, match.filament.td, match.tdMismatch);
  return (
    <div className="extra-notes">
      {note && <p className={match.tdMismatch ? "warn" : "sub"}>{note}</p>}
      {match.alternates.length > 0 && (
        <p className="sub">Same hex also listed as {match.alternates.map((item) => `${item.line} ${item.name}`).join("; ")}.</p>
      )}
      {match.filament.uncertain && match.filament.notes && <p className="sub">{match.filament.notes}</p>}
      {match.filament.uncertain && <p className="sub">Hex uncertain.</p>}
      <a href={match.filament.source_url} target="_blank" rel="noreferrer">
        Published source
      </a>
    </div>
  );
}

function draftFrom(body: Record<string, unknown>): SettingsDraft {
  return {
    officialLive: Boolean(body.officialLive),
    spoolmanDb: Boolean(body.spoolmanDb),
    spoolmanDbUrl: String(body.spoolmanDbUrl || ""),
    schedule: String(body.schedule || "off"),
    spoolmanUrl: String(body.spoolmanUrl || ""),
    inventoryOnly: Boolean(body.inventoryOnly),
  };
}

function SettingsPage({
  onSaved,
  onInventory,
  onDirty,
  onCatalog,
}: {
  onSaved: (body: { inventoryOnly?: boolean; spoolmanUrl?: string }) => void;
  onInventory: (spools: SpoolRecord[]) => void;
  onDirty: (dirty: boolean) => void;
  onCatalog: () => void;
}) {
  const [saved, setSaved] = useState<SettingsDraft | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [keySet, setKeySet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState("Live sources stay off until you enable them and save. The bundled data is always available.");
  const [bannerKind, setBannerKind] = useState<"note" | "ok" | "error">("note");
  const dirty = saved !== null && draft !== null && !settingsEqual(saved, draft, keyDraft);

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function load() {
    try {
      const response = await fetch("/api/settings");
      if (!response.ok) throw new Error("The settings API is not running.");
      const body = await response.json();
      const next = draftFrom(body);
      setSaved(next);
      setDraft((current) => (current && saved && !settingsEqual(saved, current, keyDraft) ? current : next));
      setStatus(body);
      setKeySet(Boolean(body.spoolmanKeySet));
      onSaved(body);
      if (body.spoolmanUrl) {
        const inventoryResponse = await fetch("/api/spoolman/inventory");
        const inventoryBody = await inventoryResponse.json();
        onInventory(inventoryBody.spools ?? []);
      }
    } catch (error) {
      setBannerKind("error");
      setBanner(error instanceof Error ? error.message : "Settings are unavailable.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const officialRunning = Boolean((status?.official as { running?: boolean } | undefined)?.running);
    const communityRunning = Boolean((status?.community as { running?: boolean } | undefined)?.running);
    if (!officialRunning && !communityRunning) return;
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [status]);

  async function refreshStatus() {
    const response = await fetch("/api/settings");
    if (!response.ok) return;
    const body = await response.json();
    setStatus(body);
    const officialRunning = Boolean(body.official?.running);
    const communityRunning = Boolean(body.community?.running);
    if (!officialRunning && !communityRunning) {
      onCatalog();
      const failed = body.official?.error || body.community?.error;
      setBannerKind(failed ? "error" : "ok");
      setBanner(failed ? String(failed) : "Update finished.");
    }
  }

  async function save(): Promise<boolean> {
    if (!draft) return false;
    setSaving(true);
    setBannerKind("note");
    setBanner("Saving…");
    try {
      const response = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, spoolmanKey: keyDraft }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setBannerKind("error");
        setBanner(body.error || `Could not save (HTTP ${response.status}).`);
        return false;
      }
      const next = draftFrom(body);
      setSaved(next);
      setDraft(next);
      setStatus(body);
      setKeySet(Boolean(body.spoolmanKeySet));
      setKeyDraft("");
      onSaved(body);
      setBannerKind("ok");
      setBanner("Saved.");
      return true;
    } catch (error) {
      setBannerKind("error");
      setBanner(error instanceof Error ? error.message : "Could not save.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function updateSource(kind: "official" | "community") {
    if (!saved || !draft) return;
    const plan = planUpdate(saved, draft, keyDraft);
    if (plan.saveFirst) {
      setBanner("Saving your changes, then starting the update.");
      const ok = await save();
      if (!ok) {
        setBannerKind("error");
        setBanner("Save failed, so the update did not start.");
        return;
      }
    }
    const enabled = kind === "official" ? (plan.saveFirst ? draft.officialLive : saved.officialLive) : plan.saveFirst ? draft.spoolmanDb : saved.spoolmanDb;
    if (!enabled) {
      setBannerKind("error");
      setBanner(kind === "official" ? "Turn on official live updates and save before updating." : "Turn on SpoolmanDB and save before updating.");
      return;
    }
    const response = await fetch(`/api/sources/${kind}/update`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok && response.status !== 202) {
      setBannerKind("error");
      setBanner(body.error || body[kind]?.error || `Update did not start (HTTP ${response.status}).`);
      if (body.officialLive !== undefined) setStatus(body);
      return;
    }
    setStatus(body);
    setBannerKind("note");
    setBanner("Update started. This page will show the result when the download finishes.");
  }

  async function testSpoolman() {
    if (dirty) {
      const ok = await save();
      if (!ok) return;
    }
    const response = await fetch("/api/spoolman/test", { method: "POST" });
    const body = await response.json();
    setBannerKind(body.ok ? "ok" : "error");
    setBanner(body.ok ? "Spoolman connection succeeded." : body.error || "Connection failed.");
    if (body.ok) {
      const inventoryResponse = await fetch("/api/spoolman/inventory");
      const inventoryBody = await inventoryResponse.json();
      onInventory(inventoryBody.spools ?? []);
    }
  }

  async function downloadDiagnostics() {
    const response = await fetch("/api/diagnostics");
    if (!response.ok) {
      setBannerKind("error");
      setBanner(`Could not download diagnostics (HTTP ${response.status}).`);
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "filament-match-diagnostics.zip";
    link.click();
    URL.revokeObjectURL(url);
  }

  const official = (status?.official ?? {}) as { updatedAt?: string; lastAttemptAt?: string; count?: number; error?: string; httpStatus?: number; running?: boolean };
  const community = (status?.community ?? {}) as { updatedAt?: string; lastAttemptAt?: string; count?: number; error?: string; httpStatus?: number; running?: boolean };
  const form = draft;

  return (
    <section className="settings">
      <div className={dirty ? "savebar is-dirty" : "savebar"} role="status">
        <p className={bannerKind === "error" ? "warn" : bannerKind === "ok" ? "save-ok" : "note"}>
          {dirty ? "Unsaved changes. " : ""}
          {banner}
        </p>
        <button type="button" className={dirty ? "btn btn-primary" : "btn"} disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      <article>
        <h2>Bundled official data</h2>
        <p>Bambu Lab and Polymaker hex tables shipped in this image. Always available offline.</p>
      </article>
      <article>
        <h2>Official vendor sources (live)</h2>
        <label className="checks">
          <input
            type="checkbox"
            checked={Boolean(form?.officialLive)}
            onChange={(event) => setDraft((current) => (current ? { ...current, officialLive: event.target.checked } : current))}
          />
          Enabled
        </label>
        <button type="button" className="btn" disabled={official.running} onClick={() => void updateSource("official")}>
          {official.running ? "Updating…" : "Update now"}
        </button>
        <p className="note">
          Last success {official.updatedAt || "never"} · last attempt {official.lastAttemptAt || "never"} · {official.count || 0} colors
          {official.httpStatus ? ` · HTTP ${official.httpStatus}` : ""}
          {official.error ? ` · ${official.error}` : ""}
        </p>
      </article>
      <article>
        <h2>SpoolmanDB (community)</h2>
        <p>
          Community filament list from SpoolmanDB. MIT License, Copyright (c) 2024 Donkie. The license lets Filament
          Match use and redistribute it, including by fetching it at runtime, and requires that copyright notice and
          the permission notice stay with any copy. There is no share-alike term. This app does not bundle the
          database. A copy of the notice is written to /data when you fetch it.
        </p>
        <label className="checks">
          <input
            type="checkbox"
            checked={Boolean(form?.spoolmanDb)}
            onChange={(event) => setDraft((current) => (current ? { ...current, spoolmanDb: event.target.checked } : current))}
          />
          Enabled
        </label>
        <label className="field grow">
          URL
          <input
            value={form?.spoolmanDbUrl || ""}
            onChange={(event) => setDraft((current) => (current ? { ...current, spoolmanDbUrl: event.target.value } : current))}
          />
        </label>
        <button type="button" className="btn" disabled={community.running} onClick={() => void updateSource("community")}>
          {community.running ? "Updating…" : "Update now"}
        </button>
        <p className="note">
          Last success {community.updatedAt || "never"} · last attempt {community.lastAttemptAt || "never"} · {community.count || 0} colors
          {community.httpStatus ? ` · HTTP ${community.httpStatus}` : ""}
          {community.error ? ` · ${community.error}` : ""}
        </p>
      </article>
      <article>
        <h2>Schedule</h2>
        <label className="field">
          Automatic updates
          <select
            value={form?.schedule || "off"}
            onChange={(event) => setDraft((current) => (current ? { ...current, schedule: event.target.value } : current))}
          >
            <option value="off">Off</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        <p className="note">One run per period. A failed run waits until the next period instead of retrying immediately.</p>
      </article>
      <article>
        <h2>Spoolman</h2>
        <p>Read-only. Filament Match never writes to Spoolman. The API key stays in /data and is not logged.</p>
        <label className="field grow">
          Base URL
          <input
            value={form?.spoolmanUrl || ""}
            placeholder="http://10.6.1.248"
            onChange={(event) => setDraft((current) => (current ? { ...current, spoolmanUrl: event.target.value } : current))}
          />
        </label>
        <label className="field">
          API key
          <input
            type="password"
            value={keyDraft}
            placeholder={keySet ? "Saved" : "Optional"}
            onChange={(event) => setKeyDraft(event.target.value)}
          />
        </label>
        <button type="button" className="btn" onClick={() => void testSpoolman()}>
          Test connection
        </button>
        <label className="checks">
          <input
            type="checkbox"
            checked={Boolean(form?.inventoryOnly)}
            onChange={(event) => setDraft((current) => (current ? { ...current, inventoryOnly: event.target.checked } : current))}
          />
          Match against my inventory only
        </label>
      </article>
      <article>
        <h2>Diagnostics</h2>
        <p>Download a zip of the version, redacted settings, source status, and recent logs. The Spoolman API key is removed.</p>
        <button type="button" className="btn" onClick={() => void downloadDiagnostics()}>
          Download diagnostics
        </button>
      </article>
    </section>
  );
}

function ColorsPage({
  filters,
  onChange,
  inventory,
  inventoryOnly,
  catalog,
}: {
  filters: MatchFilters;
  onChange: (filters: MatchFilters) => void;
  inventory: SpoolRecord[];
  inventoryOnly: boolean;
  catalog: CatalogFilament[];
}) {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("all");
  const [line, setLine] = useState("all");
  const [material, setMaterial] = useState("all");
  const [finish, setFinish] = useState("all");
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState<{ key: "brand" | "line" | "name" | "material" | "finish" | "hex"; dir: "asc" | "desc" }>({
    key: "brand",
    dir: "asc",
  });
  const [picked, setPicked] = useState<Filament | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const vendors = useMemo(() => [...new Set(catalog.map((item) => item.brand))].sort(), [catalog]);
  const lines = useMemo(
    () =>
      [...new Set(catalog.filter((item) => vendor === "all" || item.brand === vendor).map((item) => item.line))].sort(),
    [catalog, vendor],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = catalog.filter((item) => {
      if (source !== "all" && item.catalogSource !== source) return false;
      if (vendor !== "all" && item.brand !== vendor) return false;
      if (line !== "all" && item.line !== line) return false;
      if (material !== "all" && item.material !== material) return false;
      if (finish !== "all" && item.finish !== finish) return false;
      if (!needle) return true;
      return [item.brand, item.line, item.name, item.hex ?? "", item.material, item.finish]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
    const factor = sort.dir === "asc" ? 1 : -1;
    return filtered.sort((a, b) => {
      const left = (a[sort.key] ?? "").toString();
      const right = (b[sort.key] ?? "").toString();
      return left.localeCompare(right) * factor || a.id.localeCompare(b.id);
    });
  }, [catalog, query, vendor, line, material, finish, source, sort]);

  function toggleSort(key: typeof sort.key) {
    setSort((current) =>
      current.key === key ? { key, dir: current.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" },
    );
  }

  async function copyHex(hex: string) {
    await navigator.clipboard.writeText(hex);
    setCopied(hex);
  }

  const pickedSource = picked ? sourceFromFilament(picked) : null;
  const pickedFilters = picked
    ? { ...filters, brands: targetsFor(pickedSource ? [pickedSource] : []) }
    : filters;

  return (
    <section className="colors">
      <div className="toolbar">
        <label className="field grow">
          Search
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Army Red, PETG, #00AE42" />
        </label>
        <label className="field">
          Vendor
          <select
            value={vendor}
            onChange={(event) => {
              setVendor(event.target.value);
              setLine("all");
            }}
          >
            <option value="all">All</option>
            {vendors.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Line
          <select value={line} onChange={(event) => setLine(event.target.value)}>
            <option value="all">All</option>
            {lines.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Material
          <select value={material} onChange={(event) => setMaterial(event.target.value)}>
            <option value="all">All</option>
            {materials.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Source
          <select value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="all">All</option>
            <option value="official">Official</option>
            <option value="community">Community</option>
          </select>
        </label>
        <label className="field">
          Finish
          <select value={finish} onChange={(event) => setFinish(event.target.value)}>
            <option value="all">All</option>
            {finishes.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="checks">
          <input
            type="checkbox"
            checked={filters.includeMulticolor === true}
            onChange={(event) => onChange({ ...filters, includeMulticolor: event.target.checked })}
          />
          Include multi-color
        </label>
        <span className="note">{rows.length} colors</span>
      </div>
      <p className="note">
        Color data {dataset.dataset_version}.{" "}
        {dataset.sources.map((source) => (
          <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
            {source.brand} source
          </a>
        ))}
      </p>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th aria-label="Swatch" />
              {(["brand", "line", "name", "material", "finish", "hex"] as const).map((key) => (
                <th key={key}>
                  <button type="button" className="sort" onClick={() => toggleSort(key)}>
                    {key === "brand" ? "Vendor" : key === "name" ? "Color" : key === "hex" ? "Hex" : key[0].toUpperCase() + key.slice(1)}
                    {sort.key === key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
              <th>TD</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <tr
                key={item.id}
                className={picked?.id === item.id ? "is-picked" : undefined}
                onClick={() => {
                  setPicked(item);
                  if (pickedSource) onChange({ ...filters, brands: targetsFor([sourceFromFilament(item)]) });
                }}
              >
                <td>
                  <span className="swatch" style={{ background: item.hex ?? "#2a2a2a" }} />
                </td>
                <td>{item.brand}</td>
                <td>{item.line}</td>
                <td>{item.name}</td>
                <td>{item.material}</td>
                <td>{item.finish}</td>
                <td>
                  {item.hex ? (
                    <button
                      type="button"
                      className="hex-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        void copyHex(item.hex!);
                      }}
                    >
                      {copied === item.hex ? "Copied" : item.hex}
                    </button>
                  ) : (
                    "—"
                  )}
                  {item.catalogSource === "official" && item.alternateHex && (
                    <div className="sub">Community {item.alternateHex}</div>
                  )}
                </td>
                <td>{item.td == null ? "—" : formatTd(item.td)}</td>
                <td className="flags">
                  {item.discontinued && <span className="tag">discontinued</span>}
                  {item.multicolor && <span className="tag">multicolor</span>}
                  {item.hex == null && <span className="tag">no official hex</span>}
                  <span className="tag tag-id">{item.catalogSource}</span>
                  {item.alternateHex && <span className="tag" title={`Community hex ${item.alternateHex}`}>hex differs</span>}
                  {(() => {
                    const stock = matchInventory({ brand: item.brand, name: item.name, hex: item.hex }, inventory);
                    return stock ? (
                      <span className="tag tag-stock" title={`Matched by ${stock.method}`}>
                        in stock · {stock.method} · {stock.spoolCount}
                      </span>
                    ) : null;
                  })()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pickedSource && (
        <section>
          <p className="note">
            Closest matches for {filamentLabel(picked!)}. Source {picked!.source_url}.
          </p>
          <ResultsTable
            groups={[{ key: "picked", title: null, note: null, sources: [pickedSource] }]}
            filters={pickedFilters}
            usageKnown={false}
            inventory={inventory}
            inventoryOnly={inventoryOnly}
            catalog={catalog}
          />
        </section>
      )}
    </section>
  );
}

function ManualPanel({ catalog, onSource }: { catalog: Filament[]; onSource: (source: SourceColor | null) => void }) {
  const [entry, setEntry] = useState<"catalog" | "hex">("catalog");
  const [brand, setBrand] = useState(catalog[0]?.brand ?? brands[0] ?? "Polymaker");
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hexText, setHexText] = useState("");
  const [name, setName] = useState("");
  const [material, setMaterial] = useState("PLA");
  const [finish, setFinish] = useState("matte");

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return catalog
      .filter((filament) => filament.brand === brand)
      .filter((filament) => {
        if (!needle) return true;
        return (
          filament.name.toLowerCase().includes(needle) ||
          filament.line.toLowerCase().includes(needle) ||
          (filament.hex ?? "").toLowerCase().includes(needle)
        );
      })
      .slice(0, 40);
  }, [brand, catalog, query]);

  const hex = normalizeHex(hexText);

  function choose(filament: Filament) {
    setPickedId(filament.id);
    onSource(sourceFromFilament(filament));
  }

  return (
    <section className="manual">
      <div className="toolbar">
        <button
          type="button"
          className={entry === "catalog" ? "btn is-on" : "btn"}
          onClick={() => {
            setEntry("catalog");
            const picked = catalog.find((filament) => filament.id === pickedId);
            onSource(picked ? sourceFromFilament(picked) : null);
          }}
        >
          Library
        </button>
        <button
          type="button"
          className={entry === "hex" ? "btn is-on" : "btn"}
          onClick={() => {
            setEntry("hex");
            onSource(hex ? sourceFromHex(hex, { name, material, finish }) : null);
          }}
        >
          Hex
        </button>
      </div>

      {entry === "catalog" ? (
        <>
          <div className="toolbar">
            <label className="field">
              Brand
              <select
                value={brand}
                onChange={(event) => {
                  setBrand(event.target.value);
                  setPickedId(null);
                  onSource(null);
                }}
              >
                {[...new Set(catalog.map((item) => item.brand))].sort().map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <label className="field grow">
              Search
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Army Red, matte, #BF312E"
              />
            </label>
          </div>
          <ul className="catalog">
            {results.map((filament) => (
              <li key={filament.id}>
                <button
                  type="button"
                  className={pickedId === filament.id ? "catalog-hit is-selected" : "catalog-hit"}
                  onClick={() => choose(filament)}
                >
                  <span className="swatch" style={{ background: filament.hex ?? "transparent" }} />
                  <span>
                    <strong>{filament.name}</strong>
                    <small>
                      {filament.line} · {filament.finish} · {filament.hex}
                      {filament.td != null ? ` · TD ${formatTd(filament.td)}` : ""}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {results.length === 40 && <p className="note">Showing the first 40 matches. Keep typing to narrow them.</p>}
        </>
      ) : (
        <div className="toolbar">
          <label className="field">
            Hex
            <input
              value={hexText}
              onChange={(event) => {
                const next = event.target.value;
                setHexText(next);
                const parsed = normalizeHex(next);
                onSource(parsed ? sourceFromHex(parsed, { name, material, finish }) : null);
              }}
              placeholder="#BF312E"
              spellCheck={false}
            />
          </label>
          <label className="field">
            Name
            <input
              value={name}
              onChange={(event) => {
                const next = event.target.value;
                setName(next);
                if (hex) onSource(sourceFromHex(hex, { name: next, material, finish }));
              }}
              placeholder="Optional"
            />
          </label>
          <label className="field">
            Material
            <select
              value={material}
              onChange={(event) => {
                setMaterial(event.target.value);
                if (hex) onSource(sourceFromHex(hex, { name, material: event.target.value, finish }));
              }}
            >
              {materials.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Finish
            <select
              value={finish}
              onChange={(event) => {
                setFinish(event.target.value);
                if (hex) onSource(sourceFromHex(hex, { name, material, finish: event.target.value }));
              }}
            >
              {finishes.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <p className="note">A typed hex is compared as-is. It is not a measurement of a physical spool.</p>
        </div>
      )}
    </section>
  );
}
