import { createReadStream, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile, chmod, stat, rename } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import JSZip from "jszip";
import { createLogger } from "./log.mjs";
import { redact, redactText } from "./redact.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(path.join(root, "version.json"), "utf8")).version;

const SPOOLMANDB_LICENSE = `MIT License

Copyright (c) 2024 Donkie

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".3mf": "application/octet-stream",
};

const defaults = {
  officialLive: false,
  spoolmanDb: false,
  spoolmanDbUrl: "https://donkie.github.io/SpoolmanDB/filaments.json",
  schedule: "off",
  spoolmanUrl: "",
  spoolmanKey: "",
  inventoryOnly: false,
};

export async function buildApp(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(root, ".data");
  const fetchImpl = options.fetchImpl || fetch;
  const log = options.log || createLogger(dataDir);
  const staticDir = options.staticDir || path.join(root, "dist");
  const settingsPath = path.join(dataDir, "settings.json");
  const cachePath = path.join(dataDir, "cache.json");
  const officialPath = path.join(dataDir, "official-live.json");
  const communityPath = path.join(dataDir, "community.json");
  const running = { official: false, community: false };
  const tasks = { official: null, community: null };

  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  app.decorate("tasks", tasks);

  async function writeAtomic(file, text, mode = 0o644) {
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    await writeFile(temporary, text, { mode });
    await rename(temporary, file);
    try {
      await chmod(file, mode);
    } catch (error) {
      log.info("chmod-skipped", { file: path.basename(file), message: error.message });
    }
  }

  async function loadJson(file, fallback) {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch {
      return fallback;
    }
  }

  async function readState() {
    const settings = { ...defaults, ...(await loadJson(settingsPath, {})) };
    const cache = await loadJson(cachePath, {
      official: { updatedAt: null, lastAttemptAt: null, count: 0, error: null, httpStatus: null },
      community: { updatedAt: null, lastAttemptAt: null, count: 0, error: null, httpStatus: null },
      inventory: { updatedAt: null, error: null, spools: [] },
    });
    for (const key of ["official", "community"]) {
      if (cache[key] && "filaments" in cache[key]) delete cache[key].filaments;
    }
    return { settings, cache };
  }

  async function saveSettings(settings) {
    await writeAtomic(settingsPath, JSON.stringify(settings, null, 2), 0o600);
  }

  async function saveCache(cache) {
    const stored = {
      official: statusOf(cache.official),
      community: statusOf(cache.community),
      inventory: {
        updatedAt: cache.inventory?.updatedAt ?? null,
        error: cache.inventory?.error ?? null,
        spools: cache.inventory?.spools ?? [],
      },
    };
    await writeAtomic(cachePath, JSON.stringify(stored));
  }

  function statusOf(entry = {}) {
    return {
      updatedAt: entry.updatedAt ?? null,
      lastAttemptAt: entry.lastAttemptAt ?? null,
      count: entry.count ?? 0,
      error: entry.error ?? null,
      httpStatus: entry.httpStatus ?? null,
    };
  }

  function publicSettings(settings, cache) {
    return {
      version,
      commit: process.env.GIT_COMMIT || "unknown",
      officialLive: settings.officialLive,
      spoolmanDb: settings.spoolmanDb,
      spoolmanDbUrl: settings.spoolmanDbUrl,
      schedule: settings.schedule,
      spoolmanUrl: settings.spoolmanUrl,
      spoolmanKeySet: Boolean(settings.spoolmanKey),
      inventoryOnly: settings.inventoryOnly,
      official: { ...statusOf(cache.official), running: running.official },
      community: { ...statusOf(cache.community), running: running.community },
      inventory: { updatedAt: cache.inventory?.updatedAt ?? null, error: cache.inventory?.error ?? null },
    };
  }

  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch {
      return "invalid-url";
    }
  }

  async function migrateEmbeddedCatalogs() {
    const cache = await loadJson(cachePath, null);
    if (!cache) return;
    let changed = false;
    if (Array.isArray(cache.community?.filaments) && !(await exists(communityPath))) {
      await writeAtomic(communityPath, JSON.stringify({ filaments: cache.community.filaments }));
      changed = true;
    }
    if (Array.isArray(cache.official?.filaments) && !(await exists(officialPath))) {
      await writeAtomic(officialPath, JSON.stringify({ filaments: cache.official.filaments }));
      changed = true;
    }
    if (changed || cache.official?.filaments || cache.community?.filaments) {
      delete cache.official?.filaments;
      delete cache.community?.filaments;
      await writeAtomic(cachePath, JSON.stringify(cache));
    }
  }

  function startOfficial() {
    if (running.official) return tasks.official;
    running.official = true;
    tasks.official = runOfficial().finally(() => {
      running.official = false;
    });
    return tasks.official;
  }

  function startCommunity() {
    if (running.community) return tasks.community;
    running.community = true;
    tasks.community = runCommunity().finally(() => {
      running.community = false;
    });
    return tasks.community;
  }

  async function runOfficial() {
    const started = Date.now();
    const { settings, cache } = await readState();
    cache.official = { ...statusOf(cache.official), lastAttemptAt: new Date().toISOString(), error: null };
    await saveCache(cache);
    const result = await runUpdateScript(dataDir, root);
    const { cache: latest } = await readState();
    if (result.code !== 0) {
      const message = (result.stderr || `update-data exited ${result.code}`).trim().slice(0, 500);
      latest.official.error = message;
      latest.official.httpStatus = Number(message.match(/HTTP (\d+)/)?.[1] || 0) || null;
      log.error("update", {
        source: "official",
        host: "us.store.bambulab.com",
        httpStatus: latest.official.httpStatus,
        count: latest.official.count,
        durationMs: Date.now() - started,
        message,
      });
    } else {
      try {
        const parsed = JSON.parse(await readFile(officialPath, "utf8"));
        latest.official = {
          ...statusOf(latest.official),
          updatedAt: new Date().toISOString(),
          count: parsed.filaments?.length ?? 0,
          error: null,
          httpStatus: 200,
        };
        log.info("update", {
          source: "official",
          host: "us.store.bambulab.com",
          httpStatus: 200,
          count: latest.official.count,
          durationMs: Date.now() - started,
        });
      } catch (error) {
        latest.official.error = error instanceof Error ? error.message : "Could not read the update.";
        log.error("update", { source: "official", message: latest.official.error, stack: error.stack, durationMs: Date.now() - started });
      }
    }
    await saveCache(latest);
  }

  async function runCommunity() {
    const started = Date.now();
    const { settings, cache } = await readState();
    const host = hostOf(settings.spoolmanDbUrl);
    cache.community = { ...statusOf(cache.community), lastAttemptAt: new Date().toISOString(), error: null };
    await saveCache(cache);
    try {
      const response = await fetchImpl(settings.spoolmanDbUrl, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status} from ${host}`);
        error.httpStatus = response.status;
        throw error;
      }
      const payload = await response.json();
      const filaments = Array.isArray(payload) ? payload : payload.filaments;
      if (!Array.isArray(filaments)) throw new Error("SpoolmanDB payload has no filaments array.");
      await writeAtomic(communityPath, JSON.stringify({ filaments }));
      await writeAtomic(path.join(dataDir, "spoolmandb-LICENSE.txt"), SPOOLMANDB_LICENSE, 0o644);
      const { cache: latest } = await readState();
      latest.community = {
        ...statusOf(latest.community),
        updatedAt: new Date().toISOString(),
        count: filaments.length,
        error: null,
        httpStatus: response.status,
      };
      await saveCache(latest);
      log.info("update", { source: "community", host, httpStatus: response.status, count: filaments.length, durationMs: Date.now() - started });
    } catch (error) {
      const { cache: latest, settings: current } = await readState();
      latest.community.error = error instanceof Error ? error.message : "SpoolmanDB fetch failed.";
      latest.community.httpStatus = error.httpStatus ?? null;
      await saveCache(latest);
      log.error("update", {
        source: "community",
        host,
        httpStatus: latest.community.httpStatus,
        count: latest.community.count,
        durationMs: Date.now() - started,
        message: latest.community.error,
        stack: error instanceof Error ? error.stack : "",
        enabled: current.spoolmanDb,
      });
    }
  }

  app.get("/api/health", async () => ({ ok: true, version }));

  app.get("/api/settings", async () => {
    const { settings, cache } = await readState();
    return publicSettings(settings, cache);
  });

  app.put("/api/settings", async (request, reply) => {
    try {
      const { settings, cache } = await readState();
      const body = request.body ?? {};
      const next = {
        ...settings,
        officialLive: Boolean(body.officialLive),
        spoolmanDb: Boolean(body.spoolmanDb),
        spoolmanDbUrl: typeof body.spoolmanDbUrl === "string" && body.spoolmanDbUrl ? body.spoolmanDbUrl : settings.spoolmanDbUrl,
        schedule: ["off", "daily", "weekly"].includes(body.schedule) ? body.schedule : settings.schedule,
        spoolmanUrl: typeof body.spoolmanUrl === "string" ? body.spoolmanUrl.replace(/\/$/, "") : settings.spoolmanUrl,
        inventoryOnly: Boolean(body.inventoryOnly),
      };
      if (typeof body.spoolmanKey === "string" && body.spoolmanKey && body.spoolmanKey !== "********" && body.spoolmanKey !== "[redacted]") {
        next.spoolmanKey = body.spoolmanKey;
      }
      await saveSettings(next);
      log.info("settings", {
        officialLive: next.officialLive,
        spoolmanDb: next.spoolmanDb,
        schedule: next.schedule,
        spoolmanHost: hostOf(next.spoolmanUrl || "http://invalid"),
        spoolmanDbHost: hostOf(next.spoolmanDbUrl),
        spoolmanKeySet: Boolean(next.spoolmanKey),
      });
      return publicSettings(next, cache);
    } catch (error) {
      log.error("settings", { message: error.message, stack: error.stack });
      return reply.code(500).send({ error: error.message || "Could not write settings." });
    }
  });

  app.post("/api/sources/:kind/update", async (request, reply) => {
    const kind = request.params.kind === "official" ? "official" : request.params.kind === "community" ? "community" : "";
    if (!kind) return reply.code(404).send({ error: "Unknown source." });
    const { settings, cache } = await readState();
    const enabled = kind === "official" ? settings.officialLive : settings.spoolmanDb;
    if (!enabled) {
      const label = kind === "official" ? "Official live updates are off." : "SpoolmanDB is off. Save the enabled setting before updating.";
      return reply.code(409).send({ ...publicSettings(settings, cache), error: label });
    }
    if (kind === "official") startOfficial();
    else startCommunity();
    const state = await readState();
    return reply.code(202).send(publicSettings(state.settings, state.cache));
  });

  app.get("/api/catalog/:source", async (request) => {
    const file = request.params.source === "official" ? officialPath : communityPath;
    try {
      const parsed = JSON.parse(await readFile(file, "utf8"));
      const filaments = Array.isArray(parsed) ? parsed : parsed.filaments;
      return { filaments: Array.isArray(filaments) ? filaments : [] };
    } catch {
      return { filaments: [] };
    }
  });

  app.post("/api/spoolman/test", async (_request, reply) => {
    const { settings, cache } = await readState();
    if (!settings.spoolmanUrl) return reply.code(400).send({ ok: false, error: "Spoolman URL is empty." });
    try {
      await spoolmanFetch(fetchImpl, settings, "/api/v1/filament?limit=1");
      cache.inventory.error = null;
      await saveCache(cache);
      log.info("spoolman-test", { host: hostOf(settings.spoolmanUrl), ok: true });
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Connection failed.";
      cache.inventory.error = message;
      await saveCache(cache);
      log.error("spoolman-test", { host: hostOf(settings.spoolmanUrl), message });
      return reply.code(502).send({ ok: false, error: message });
    }
  });

  app.get("/api/spoolman/inventory", async () => {
    const { settings, cache } = await readState();
    if (!settings.spoolmanUrl) return { spools: [], error: null };
    try {
      const spools = await spoolmanFetch(fetchImpl, settings, "/api/v1/spool");
      const rows = (Array.isArray(spools) ? spools : [])
        .filter((spool) => !spool.archived)
        .map((spool) => ({
          id: spool.id,
          vendor: spool.filament?.vendor?.name || spool.filament?.vendor || "",
          name: spool.filament?.name || "",
          hex: spool.filament?.color_hex || null,
          remainingGrams: spool.remaining_weight ?? null,
          location: spool.location || null,
          archived: false,
        }));
      cache.inventory = { updatedAt: new Date().toISOString(), error: null, spools: rows };
      await saveCache(cache);
      return { spools: rows, error: null, inventoryOnly: settings.inventoryOnly };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Spoolman fetch failed.";
      cache.inventory.error = message;
      await saveCache(cache);
      return { spools: cache.inventory.spools || [], error: message, inventoryOnly: settings.inventoryOnly };
    }
  });

  app.get("/api/diagnostics", async (_request, reply) => {
    const { settings, cache } = await readState();
    const zip = new JSZip();
    zip.file("version.txt", `version ${version}\ncommit ${process.env.GIT_COMMIT || "unknown"}\n`);
    zip.file("settings.json", JSON.stringify(redact(settings), null, 2));
    zip.file("status.json", JSON.stringify(publicSettings(settings, cache), null, 2));
    let logText = "";
    try {
      logText += await readFile(`${log.file}.1`, "utf8");
    } catch {
      // no rotated log
    }
    try {
      logText += await readFile(log.file, "utf8");
    } catch {
      // no log yet
    }
    zip.file("filament-match.log", redactText(logText, [settings.spoolmanKey]).slice(-200000));
    const body = await zip.generateAsync({ type: "nodebuffer" });
    reply.header("Content-Type", "application/zip");
    reply.header("Content-Disposition", 'attachment; filename="filament-match-diagnostics.zip"');
    return reply.send(body);
  });

  app.get("/*", async (request, reply) => {
    const requested = request.url.split("?")[0];
    const file = path.normalize(path.join(staticDir, requested === "/" ? "index.html" : requested));
    if (!file.startsWith(staticDir)) return reply.code(403).send();
    try {
      await stat(file);
      const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
      reply.header("Content-Type", type);
      reply.header("Cache-Control", "no-cache");
      return createReadStream(file);
    } catch {
      reply.header("Content-Type", "text/html; charset=utf-8");
      return createReadStream(path.join(staticDir, "index.html"));
    }
  });

  const day = 24 * 60 * 60 * 1000;
  function scheduleDue(schedule, lastRun, now) {
    if (schedule === "off") return false;
    if (!lastRun) return true;
    const previous = new Date(lastRun).getTime();
    if (Number.isNaN(previous)) return true;
    const elapsed = now.getTime() - previous;
    return schedule === "daily" ? elapsed >= day : elapsed >= 7 * day;
  }

  const timer = setInterval(async () => {
    const { settings, cache } = await readState();
    const now = new Date();
    if (settings.officialLive && !running.official && scheduleDue(settings.schedule, cache.official?.lastAttemptAt ?? null, now)) {
      log.info("schedule", { source: "official", schedule: settings.schedule });
      startOfficial();
    }
    if (settings.spoolmanDb && !running.community && scheduleDue(settings.schedule, cache.community?.lastAttemptAt ?? null, now)) {
      log.info("schedule", { source: "community", schedule: settings.schedule });
      startCommunity();
    }
  }, 60 * 1000);
  timer.unref?.();

  await mkdir(dataDir, { recursive: true });
  await migrateEmbeddedCatalogs();
  app.addHook("onClose", async () => clearInterval(timer));
  return app;
}

function runUpdateScript(dataDir, rootDir) {
  return new Promise((resolve) => {
    const output = path.join(dataDir, "official-live.json");
    const child = spawn("python3", [path.join(rootDir, "scripts/update-data")], {
      cwd: rootDir,
      env: {
        ...process.env,
        FILAMENT_MATCH_OUTPUT: output,
        FILAMENT_MATCH_HTTP_CACHE: path.join(dataDir, "http-cache"),
      },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      resolve({ code, stderr: stderr.slice(-2000), output });
    });
  });
}

async function spoolmanFetch(fetchImpl, settings, route) {
  const headers = { Accept: "application/json" };
  if (settings.spoolmanKey) headers.Authorization = `Bearer ${settings.spoolmanKey}`;
  const response = await fetchImpl(`${settings.spoolmanUrl}${route}`, { headers });
  if (!response.ok) throw new Error(`Spoolman returned ${response.status}`);
  return response.json();
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataDir = process.env.DATA_DIR || path.join(root, ".data");
  const port = Number(process.env.PORT || 8080);
  const app = await buildApp({ dataDir });
  await app.listen({ port, host: "0.0.0.0" });
}
