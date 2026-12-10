import { useMemo, useState } from "react";
import { normalizeHex } from "./lib/color";
import {
  brands,
  dataset,
  filaments,
  finishes,
  materials,
  sourceFromFilament,
  sourceFromHex,
  toSourceColor,
} from "./lib/dataset";
import { formatDelta, formatGrams, formatTd, tdNote } from "./lib/format";
import { rankMatches } from "./lib/match";
import { parse3mf } from "./lib/parse3mf";
import type { Filament, MatchFilters, SourceColor } from "./lib/types";

type Theme = "light" | "dark";
type Mode = "file" | "manual";
type FileState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      filename: string;
      usageKnown: boolean;
      warnings: string[];
      sources: SourceColor[];
    };

const INITIAL_FILTERS: MatchFilters = {
  brands: ["Bambu Lab"],
  topN: 3,
  material: "same",
  finish: "same",
};

export function App() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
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
    <>
      <header className="site-header">
        <div className="brand-lockup">
          <p className="eyebrow">Color match for 3MF projects</p>
          <h1>Filament Match</h1>
          <p className="lede">Drop in a project file and see the closest spool from another brand.</p>
        </div>
        <button
          type="button"
          className="theme-toggle"
          onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
      </header>

      <div className="privacy" role="note">
        <strong>Your file stays on this machine.</strong>
        <span>
          Filament Match reads the 3MF in your browser. It is not uploaded, there is no account, and there is no
          analytics. Paid models never leave this device.
        </span>
      </div>

      <div className="modes" role="tablist" aria-label="How to choose a color">
        <button type="button" role="tab" aria-selected={mode === "file"} onClick={() => setMode("file")}>
          Project file
        </button>
        <button type="button" role="tab" aria-selected={mode === "manual"} onClick={() => setMode("manual")}>
          Enter a color
        </button>
      </div>

      {mode === "file" ? (
        <FilePanel state={fileState} onFile={loadFile} onSample={loadSample} />
      ) : (
        <ManualPanel
          onSource={(source) => {
            setManualSource(source);
            setFilters((current) => ({ ...current, brands: targetsFor(source ? [source] : []) }));
          }}
        />
      )}

      {sources.length > 0 && (
        <Filters filters={filters} onChange={setFilters} targetNote={targetNote} />
      )}

      {mode === "file" && fileState.status === "ready" && (
        <FileResults state={fileState} filters={filters} />
      )}
      {mode === "manual" && manualSource && (
        <section className="results">
          <h2>Matches</h2>
          <SourceCard source={manualSource} filters={filters} />
        </section>
      )}

      <footer className="site-footer">
        <p>
          Published hex values only approximate a real spool. Lighting, finish, and batch variation all change what you
          see. ΔE is a guide to how far apart two hex values are, not a guarantee the prints will match. TD
          (transmission distance) is separate from color: a small ΔE with a mismatched TD can still look wrong in a
          HueForge print.
        </p>
        <p>
          Some official tables publish the same hex for more than one color, including several whites as #FFFFFF and
          Bambu PLA Matte Charcoal as #000000. ΔE cannot tell those apart.
        </p>
        <p className="footer-meta">
          Color data {dataset.dataset_version} · {filaments.length} filaments · Nothing from your project is sent with
          this page.
        </p>
      </footer>
    </>
  );
}

function targetsFor(sources: SourceColor[]): string[] {
  const relevant = sources.some((source) => source.used) ? sources.filter((source) => source.used) : sources;
  const present = new Set(relevant.map((source) => source.brand).filter((brand): brand is string => Boolean(brand)));
  if (present.size === 1 && present.has("Bambu Lab")) return ["Polymaker"];
  return ["Bambu Lab"];
}

function FilePanel({
  state,
  onFile,
  onSample,
}: {
  state: FileState;
  onFile: (file: File) => Promise<void>;
  onSample: () => Promise<void>;
}) {
  return (
    <section className="panel">
      <label
        className="drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) void onFile(file);
        }}
      >
        <input
          type="file"
          accept=".3mf,application/vnd.ms-package.3dmanufacturing-3dmodel+xml"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void onFile(file);
          }}
        />
        <span className="drop-title">Drop a .3mf here</span>
        <span className="drop-copy">or click to choose a Bambu Studio, OrcaSlicer, or PrusaSlicer project</span>
      </label>
      <div className="sample-row">
        <button type="button" className="secondary" onClick={() => void onSample()}>
          Load sample project
        </button>
        <p>A made-up project with PolyTerra Matte Army Red and PolyLite PLA Green used on the plate.</p>
      </div>
      {state.status === "error" && (
        <p className="error" role="alert">
          {state.message}
        </p>
      )}
      {state.status === "ready" && (
        <p className="file-name">
          <span>{state.filename}</span>
          <span>
            {state.sources.length} filament{state.sources.length === 1 ? "" : "s"} with a color
          </span>
        </p>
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
          filament.hex.toLowerCase().includes(needle)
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
    <section className="panel">
      <div className="entry-switch">
        <button
          type="button"
          aria-pressed={entry === "catalog"}
          onClick={() => {
            setEntry("catalog");
            const picked = filaments.find((filament) => filament.id === pickedId);
            onSource(picked ? sourceFromFilament(picked) : null);
          }}
        >
          Library color
        </button>
        <button
          type="button"
          aria-pressed={entry === "hex"}
          onClick={() => {
            setEntry("hex");
            onSource(hex ? sourceFromHex(hex, { name, material, finish }) : null);
          }}
        >
          Type a hex
        </button>
      </div>

      {entry === "catalog" ? (
        <>
          <div className="manual-grid">
            <label>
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
            <label>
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
                  <span className="swatch" style={{ background: filament.hex }} />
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
          {results.length === 40 && <p className="hint">Showing the first 40 matches. Keep typing to narrow them.</p>}
        </>
      ) : (
        <div className="manual-grid">
          <label>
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
          <label>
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
          <label>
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
          <label>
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
          <p className="hint">A typed hex is compared as-is. It is not a measurement of a physical spool.</p>
        </div>
      )}
    </section>
  );
}

function Filters({
  filters,
  onChange,
  targetNote,
}: {
  filters: MatchFilters;
  onChange: (filters: MatchFilters) => void;
  targetNote: boolean;
}) {
  function toggleBrand(brand: string) {
    const next = filters.brands.includes(brand)
      ? filters.brands.filter((item) => item !== brand)
      : [...filters.brands, brand];
    onChange({ ...filters, brands: next });
  }

  return (
    <section className="filters">
      <fieldset>
        <legend>Target brands</legend>
        <div className="checks">
          {brands.map((brand) => (
            <label key={brand}>
              <input type="checkbox" checked={filters.brands.includes(brand)} onChange={() => toggleBrand(brand)} />
              {brand}
            </label>
          ))}
        </div>
      </fieldset>
      <label>
        Material
        <select
          value={filters.material}
          onChange={(event) => onChange({ ...filters, material: event.target.value as MatchFilters["material"] })}
        >
          <option value="same">Same as this filament</option>
          <option value="any">Any material</option>
          {materials.map((material) => (
            <option key={material} value={material}>
              {material} only
            </option>
          ))}
        </select>
      </label>
      <label>
        Finish
        <select
          value={filters.finish}
          onChange={(event) => onChange({ ...filters, finish: event.target.value as MatchFilters["finish"] })}
        >
          <option value="same">Same finish</option>
          <option value="any">Any finish, prefer the same</option>
          {finishes.map((finish) => (
            <option key={finish} value={finish}>
              {finish} only
            </option>
          ))}
        </select>
      </label>
      <label>
        Per brand
        <select
          value={filters.topN}
          onChange={(event) => onChange({ ...filters, topN: Number(event.target.value) })}
        >
          {[1, 2, 3, 5, 8].map((count) => (
            <option key={count} value={count}>
              Top {count}
            </option>
          ))}
        </select>
      </label>
      <p className="hint filter-hint">
        Same finish keeps matte with matte. Under 2 ΔE is near-identical, 2–5 is close, 5–10 is noticeable, and above
        10 is a rough match.
        {targetNote && " These filaments are already Bambu Lab, so the matches start with Polymaker."}
      </p>
    </section>
  );
}

function FileResults({ state, filters }: { state: Extract<FileState, { status: "ready" }>; filters: MatchFilters }) {
  const used = state.sources.filter((source) => source.used === true);
  const unused = state.sources.filter((source) => source.used === false);
  const unknown = state.sources.filter((source) => source.used == null);

  return (
    <section className="results">
      {state.warnings.length > 0 && (
        <ul className="warnings">
          {state.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {!state.usageKnown && (
        <p className="hint">
          This file doesn't say which filaments were used on a plate, so every color in the project is listed together.
        </p>
      )}
      {state.usageKnown && (
        <>
          <h2>Used on a plate</h2>
          {used.length === 0 ? (
            <p className="hint">No filament in this file is marked as used.</p>
          ) : (
            used.map((source) => <SourceCard key={source.key} source={source} filters={filters} />)
          )}
          <h2>Defined, not used</h2>
          {unused.length === 0 ? (
            <p className="hint">Every filament with a color is used on a plate.</p>
          ) : (
            unused.map((source) => <SourceCard key={source.key} source={source} filters={filters} />)
          )}
        </>
      )}
      {unknown.length > 0 && unknown.map((source) => <SourceCard key={source.key} source={source} filters={filters} />)}
    </section>
  );
}

function SourceCard({ source, filters }: { source: SourceColor; filters: MatchFilters }) {
  const grouped = useMemo(() => {
    const matches = rankMatches(source, filaments, filters);
    const byBrand = new Map<string, typeof matches>();
    for (const match of matches) {
      const list = byBrand.get(match.filament.brand) ?? [];
      list.push(match);
      byBrand.set(match.filament.brand, list);
    }
    return [...byBrand.entries()];
  }, [source, filters]);

  const usage =
    source.used == null
      ? null
      : source.used
        ? `Used${source.plates.length ? ` on plate ${source.plates.join(", ")}` : ""}${
            source.usedGrams != null ? ` · ${formatGrams(source.usedGrams)} g` : ""
          }`
        : "Not used";

  return (
    <article className="source-card">
      <header className="source-head">
        <span className="swatch swatch-lg" style={{ background: source.hex }} />
        <div>
          <div className="source-title">
            <h3>{source.title}</h3>
            {source.slot != null && <span className="tag">Slot {source.slot}</span>}
            {usage && <span className={source.used ? "tag tag-used" : "tag"}>{usage}</span>}
            {source.isSupport && <span className="tag">Support</span>}
          </div>
          <p className="meta">
            {[source.brand, source.line, source.material, source.finish].filter(Boolean).join(" · ")}
            {" · "}
            <span className="hex">{source.hex}</span>
            {source.td != null ? ` · TD ${formatTd(source.td)}` : ""}
          </p>
          {source.profile && source.inLibrary && (
            <p className="hint">{source.profile}</p>
          )}
          {!source.inLibrary && (
            <p className="hint">
              No library color uses this exact hex. Matches below use the hex
              {source.profile ? ` from “${source.profile}”` : ""}.
            </p>
          )}
          {source.material == null && filters.material === "same" && (
            <p className="hint">Material isn't set, so matches aren't limited to one material.</p>
          )}
          {source.finish == null && filters.finish === "same" && (
            <p className="hint">Finish isn't set, so matches aren't limited to one finish.</p>
          )}
        </div>
      </header>

      {filters.brands.length === 0 && <p className="hint">Select a target brand to see matches.</p>}
      {filters.brands.length > 0 && grouped.length === 0 && (
        <p className="hint">No filaments in the selected brands match these filters.</p>
      )}
      {grouped.map(([brand, matches]) => (
        <div key={brand} className="brand-block">
          <h4>{brand}</h4>
          <ol>
            {matches.map((match) => {
              const note = tdNote(source.td, match.filament.td, match.tdMismatch);
              return (
                <li key={match.filament.id} className="match">
                  <span className="swatch" style={{ background: match.filament.hex }} />
                  <div className="match-name">
                    <strong>{match.filament.name}</strong>
                    <small>
                      {match.filament.line} · {match.filament.finish}
                      {match.filament.material !== source.material ? ` · ${match.filament.material}` : ""}
                      {match.filament.uncertain ? " · hex uncertain" : ""}
                    </small>
                  </div>
                  <span className="hex">{match.filament.hex}</span>
                  <span className="delta">ΔE {formatDelta(match.deltaE)}</span>
                  <span className={`pill pill-${match.closeness.id}`}>{match.closeness.label}</span>
                  <div className="match-notes">
                    {note && <p className={match.tdMismatch ? "td-warn" : "hint"}>{note}</p>}
                    {match.alternates.length > 0 && (
                      <p className="hint">
                        Same hex also listed as{" "}
                        {match.alternates.map((item) => `${item.line} ${item.name}`).join("; ")}.
                      </p>
                    )}
                    {match.filament.uncertain && match.filament.notes && <p className="hint">{match.filament.notes}</p>}
                    <a href={match.filament.source_url} target="_blank" rel="noreferrer">
                      Published source
                    </a>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </article>
  );
}
