import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile, chmod, stat } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR || path.join(root, ".data");
const staticDir = path.join(root, "dist");
const port = Number(process.env.PORT || 8080);
const settingsPath = path.join(dataDir, "settings.json");
const cachePath = path.join(dataDir, "cache.json");

const defaults = {
  officialLive: false,
  spoolmanDb: false,
  spoolmanDbUrl: "https://donkie.github.io/SpoolmanDB/filaments.json",
  schedule: "off",
  spoolmanUrl: "",
  spoolmanKey: "",
  inventoryOnly: false,
};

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

const app = Fastify({ logger: false });

async function loadJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function saveSettings(settings) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(settingsPath, JSON.stringify(settings, null, 2));
  await chmod(settingsPath, 0o600);
}

function publicSettings(settings, cache) {
  return {
    officialLive: settings.officialLive,
    spoolmanDb: settings.spoolmanDb,
    spoolmanDbUrl: settings.spoolmanDbUrl,
    schedule: settings.schedule,
    spoolmanUrl: settings.spoolmanUrl,
    spoolmanKeySet: Boolean(settings.spoolmanKey),
    inventoryOnly: settings.inventoryOnly,
    official: cache.official,
    community: cache.community,
    inventory: cache.inventory,
  };
}

async function readState() {
  const settings = { ...defaults, ...(await loadJson(settingsPath, {})) };
  const cache = await loadJson(cachePath, {
    official: { updatedAt: null, count: 0, error: null, filaments: null },
    community: { updatedAt: null, count: 0, error: null, filaments: null },
    inventory: { updatedAt: null, error: null, spools: [] },
  });
  return { settings, cache };
}

async function saveCache(cache) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(cachePath, JSON.stringify(cache));
}

function runUpdateScript() {
  return new Promise((resolve) => {
    const output = path.join(dataDir, "official-live.json");
    const child = spawn("python3", [path.join(root, "scripts/update-data"), "--output", output], {
      cwd: root,
      env: { ...process.env, FILAMENT_MATCH_OUTPUT: output },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      resolve({ code, stderr: stderr.slice(0, 500), output });
    });
  });
}

app.get("/api/health", async () => ({ ok: true }));

app.get("/api/settings", async () => {
  const { settings, cache } = await readState();
  return publicSettings(settings, cache);
});

app.put("/api/settings", async (request) => {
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
  if (typeof body.spoolmanKey === "string" && body.spoolmanKey && body.spoolmanKey !== "********") {
    next.spoolmanKey = body.spoolmanKey;
  }
  await saveSettings(next);
  return publicSettings(next, cache);
});

app.post("/api/sources/official/update", async (_request, reply) => {
  const { settings, cache } = await readState();
  if (!settings.officialLive) {
    cache.official.error = "Official live updates are off.";
    await saveCache(cache);
    return reply.code(400).send(publicSettings(settings, cache));
  }
  const result = await runUpdateScript();
  if (result.code !== 0) {
    cache.official.error = result.stderr || `update-data exited ${result.code}`;
  } else {
    try {
      const parsed = JSON.parse(await readFile(result.output, "utf8"));
      cache.official = {
        updatedAt: new Date().toISOString(),
        count: parsed.filaments?.length ?? 0,
        error: null,
        filaments: parsed.filaments ?? [],
      };
    } catch (error) {
      cache.official.error = error instanceof Error ? error.message : "Could not read the update.";
    }
  }
  await saveCache(cache);
  return publicSettings(settings, cache);
});

app.post("/api/sources/community/update", async (_request, reply) => {
  const { settings, cache } = await readState();
  if (!settings.spoolmanDb) {
    cache.community.error = "SpoolmanDB is off.";
    await saveCache(cache);
    return reply.code(400).send(publicSettings(settings, cache));
  }
  try {
    const response = await fetch(settings.spoolmanDbUrl);
    if (!response.ok) throw new Error(`SpoolmanDB returned ${response.status}`);
    const payload = await response.json();
    const filaments = Array.isArray(payload) ? payload : payload.filaments;
    if (!Array.isArray(filaments)) throw new Error("SpoolmanDB payload has no filaments array.");
    cache.community = { updatedAt: new Date().toISOString(), count: filaments.length, error: null, filaments };
    await writeFile(path.join(dataDir, "spoolmandb-LICENSE.txt"), SPOOLMANDB_LICENSE);
    await chmod(path.join(dataDir, "spoolmandb-LICENSE.txt"), 0o644);
  } catch (error) {
    cache.community.error = error instanceof Error ? error.message : "SpoolmanDB fetch failed.";
  }
  await saveCache(cache);
  return publicSettings(settings, cache);
});

async function spoolmanFetch(settings, route) {
  const headers = { Accept: "application/json" };
  if (settings.spoolmanKey) headers.Authorization = `Bearer ${settings.spoolmanKey}`;
  const response = await fetch(`${settings.spoolmanUrl}${route}`, { headers });
  if (!response.ok) throw new Error(`Spoolman returned ${response.status}`);
  return response.json();
}

app.post("/api/spoolman/test", async (_request, reply) => {
  const { settings, cache } = await readState();
  if (!settings.spoolmanUrl) return reply.code(400).send({ ok: false, error: "Spoolman URL is empty." });
  try {
    await spoolmanFetch(settings, "/api/v1/filament?limit=1");
    cache.inventory.error = null;
    await saveCache(cache);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection failed.";
    cache.inventory.error = message;
    await saveCache(cache);
    return reply.code(502).send({ ok: false, error: message });
  }
});

app.get("/api/spoolman/inventory", async () => {
  const { settings, cache } = await readState();
  if (!settings.spoolmanUrl) return { spools: [], error: null };
  try {
    const spools = await spoolmanFetch(settings, "/api/v1/spool");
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

function scheduleDue(schedule, lastRun, now) {
  if (schedule === "off") return false;
  if (!lastRun) return true;
  const previous = new Date(lastRun).getTime();
  if (Number.isNaN(previous)) return true;
  const elapsed = now.getTime() - previous;
  const day = 24 * 60 * 60 * 1000;
  return schedule === "daily" ? elapsed >= day : elapsed >= 7 * day;
}

setInterval(async () => {
  const { settings, cache } = await readState();
  const now = new Date();
  if (settings.officialLive && scheduleDue(settings.schedule, cache.official?.updatedAt ?? null, now)) {
    app.inject({ method: "POST", url: "/api/sources/official/update" });
  }
  if (settings.spoolmanDb && scheduleDue(settings.schedule, cache.community?.updatedAt ?? null, now)) {
    app.inject({ method: "POST", url: "/api/sources/community/update" });
  }
}, 60 * 1000);

await mkdir(dataDir, { recursive: true });
await app.listen({ port, host: "0.0.0.0" });
