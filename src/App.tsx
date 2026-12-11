import { useMemo, useState } from "react";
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
import { APP_VERSION } from "./version";

type Theme = "light" | "dark";
type Mode = "file" | "manual" | "colors";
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

  const fileSources = fileState.status === "ready" ? fileState.sources : [];
  const sources = mode === "file" ? fileSources : manualSource ? [manualSource] : [];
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
          <button type="button" aria-current={mode === "file" ? "page" : undefined} onClick={() => setMode("file")}>
            Project
          </button>
          <button type="button" aria-current={mode === "manual" ? "page" : undefined} onClick={() => setMode("manual")}>
            Enter a color
          </button>
          <button type="button" aria-current={mode === "colors" ? "page" : undefined} onClick={() => setMode("colors")}>
            Colors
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
          <h1>{mode === "file" ? "Project" : mode === "colors" ? "Colors" : "Enter a color"}</h1>
          <HelpButton />
          <p className="privacy">Files stay in this browser. Nothing is uploaded.</p>
        </header>

        {mode === "file" ? (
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
            {fileState.status === "ready" && <FileResults state={fileState} filters={filters} />}
            {fileState.status !== "ready" && fileState.status !== "error" && (
              <p className="empty">Drop a .3mf here, or use Upload.</p>
            )}
          </>
        ) : (
          <>
            <ManualPanel
              onSource={(source) => {
                setManualSource(source);
                setFilters((current) => ({ ...current, brands: targetsFor(source ? [source] : []) }));
              }}
            />
            {sources.length > 0 && (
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
              />
            )}
          </>
        )}
        {mode === "colors" && <ColorsPage filters={filters} onChange={setFilters} />}

        <footer className="foot">
          ΔE compares published hex values, not a physical spool. TD is separate and matters for HueForge. Color data{" "}
          {dataset.dataset_version} · {filaments.length} filaments.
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

function FileResults({ state, filters }: { state: Extract<FileState, { status: "ready" }>; filters: MatchFilters }) {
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
      <ResultsTable groups={groups} filters={filters} usageKnown={state.usageKnown} />
    </>
  );
}

function ResultsTable({
  groups,
  filters,
  usageKnown,
}: {
  groups: ReturnType<typeof groupSources>;
  filters: MatchFilters;
  usageKnown: boolean;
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
            <GroupRows key={group.key} group={group} filters={filters} />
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
}: {
  group: ReturnType<typeof groupSources>[number];
  filters: MatchFilters;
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
        <ResultRows key={`${group.key}-${source.key}`} source={source} filters={filters} />
      ))}
    </>
  );
}

function ResultRows({ source, filters }: { source: SourceColor; filters: MatchFilters }) {
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => rankMatches(source, filaments, filters), [source, filters]);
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

function ColorsPage({
  filters,
  onChange,
}: {
  filters: MatchFilters;
  onChange: (filters: MatchFilters) => void;
}) {
  const [query, setQuery] = useState("");
  const [vendor, setVendor] = useState("all");
  const [line, setLine] = useState("all");
  const [material, setMaterial] = useState("all");
  const [finish, setFinish] = useState("all");
  const [sort, setSort] = useState<{ key: "brand" | "line" | "name" | "material" | "finish" | "hex"; dir: "asc" | "desc" }>({
    key: "brand",
    dir: "asc",
  });
  const [picked, setPicked] = useState<Filament | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const lines = useMemo(
    () =>
      [...new Set(filaments.filter((item) => vendor === "all" || item.brand === vendor).map((item) => item.line))].sort(),
    [vendor],
  );

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = filaments.filter((item) => {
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
  }, [query, vendor, line, material, finish, sort]);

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
            {brands.map((item) => (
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
                </td>
                <td>{item.td == null ? "—" : formatTd(item.td)}</td>
                <td className="flags">
                  {item.discontinued && <span className="tag">discontinued</span>}
                  {item.multicolor && <span className="tag">multicolor</span>}
                  {item.hex == null && <span className="tag">no official hex</span>}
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
          />
        </section>
      )}
    </section>
  );
}

function ManualPanel({ onSource }: { onSource: (source: SourceColor | null) => void }) {
  const [entry, setEntry] = useState<"catalog" | "hex">("catalog");
  const [brand, setBrand] = useState(brands[0] ?? "Polymaker");
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hexText, setHexText] = useState("");
  const [name, setName] = useState("");
  const [material, setMaterial] = useState("PLA");
  const [finish, setFinish] = useState("matte");

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return filaments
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
  }, [brand, query]);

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
            const picked = filaments.find((filament) => filament.id === pickedId);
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
                {brands.map((item) => (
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
