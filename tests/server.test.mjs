import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { buildApp } from "../server/index.mjs";

const secret = "super-secret-spoolman-key";

async function start(fetchImpl = fetch) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "filament-match-"));
  const app = await buildApp({ dataDir, fetchImpl });
  return { app, dataDir };
}

test("a failed SpoolmanDB download keeps the source enabled and the last file", async () => {
  const { app, dataDir } = await start(async () => {
    throw Object.assign(new Error("HTTP 429 from donkie.github.io"), { httpStatus: 429 });
  });
  try {
    const saved = await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { spoolmanDb: true, spoolmanKey: secret },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(saved.json().spoolmanDb, true);
    const previous = JSON.stringify({ filaments: [{ id: "kept" }] });
    await writeFile(path.join(dataDir, "community.json"), previous);

    const started = await app.inject({ method: "POST", url: "/api/sources/community/update" });
    assert.equal(started.statusCode, 202);
    await app.tasks.community;

    const settings = (await app.inject({ method: "GET", url: "/api/settings" })).json();
    assert.equal(settings.spoolmanDb, true);
    assert.match(settings.community.error, /HTTP 429/);
    assert.equal(settings.community.httpStatus, 429);
    assert.equal(await readFile(path.join(dataDir, "community.json"), "utf8"), previous);

    const refused = await app.inject({ method: "POST", url: "/api/sources/official/update" });
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().officialLive, false);
  } finally {
    await app.close();
  }
});

test("the diagnostics export never contains the API key", async () => {
  const { app, dataDir } = await start();
  try {
    await app.inject({
      method: "PUT",
      url: "/api/settings",
      payload: { spoolmanUrl: "http://10.6.1.248", spoolmanKey: secret },
    });
    const response = await app.inject({ method: "GET", url: "/api/diagnostics" });
    assert.equal(response.statusCode, 200);
    const zip = await JSZip.loadAsync(response.rawPayload);
    let combined = "";
    for (const name of Object.keys(zip.files)) combined += await zip.files[name].async("string");
    assert.equal(combined.includes(secret), false);
    assert.match(combined, /\[redacted\]/);
    assert.match(combined, /0\.5\.1/);
    const log = await readFile(path.join(dataDir, "logs", "filament-match.log"), "utf8");
    assert.equal(log.includes(secret), false);
  } finally {
    await app.close();
  }
});
