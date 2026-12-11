import { mkdir, stat, rename, appendFile } from "node:fs/promises";
import path from "node:path";
import { redact } from "./redact.mjs";

const MAX_BYTES = 2 * 1024 * 1024;

export function createLogger(dataDir) {
  const dir = path.join(dataDir, "logs");
  const file = path.join(dir, "filament-match.log");
  let chain = Promise.resolve();

  function write(level, event, fields = {}) {
    const line = `${JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      ...redact(fields),
    })}\n`;
    process.stdout.write(line);
    chain = chain.then(() => appendRotated(dir, file, line)).catch((error) => {
      process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level: "error", event: "log-write-failed", message: error.message })}\n`);
    });
    return chain;
  }

  return {
    info: (event, fields) => write("info", event, fields),
    error: (event, fields) => write("error", event, fields),
    file,
  };
}

async function appendRotated(dir, file, line) {
  await mkdir(dir, { recursive: true });
  try {
    const info = await stat(file);
    if (info.size > MAX_BYTES) await rename(file, `${file}.1`);
  } catch {
    // The log does not exist yet.
  }
  await appendFile(file, line);
}
