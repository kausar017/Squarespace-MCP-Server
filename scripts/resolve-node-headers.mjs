import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import envPaths from "env-paths";

const DEFAULT_DEV_DIR = envPaths("node-gyp", { suffix: "" }).cache;

export function resolveHeadersDir(targetVersion, devDir = DEFAULT_DEV_DIR) {
  return join(devDir, targetVersion);
}

export function readHeaderConfig(headersDir) {
  const configPath = join(headersDir, "include", "node", "config.gypi");
  if (!existsSync(configPath)) {
    return null;
  }
  const raw = readFileSync(configPath, "utf8");
  const json = raw
    .replace(/#.*/g, "")
    .replace(/'$\s+'/mg, "")
    .replace(/'/g, '"');
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function validateHeaders(headersDir, targetVersion) {
  const errors = [];
  const configGypiPath = join(headersDir, "include", "node", "config.gypi");
  const commonGypiPath = join(headersDir, "include", "node", "common.gypi");

  if (!existsSync(headersDir)) {
    errors.push(`Headers directory does not exist: ${headersDir}`);
    return { valid: false, errors, config: null };
  }

  if (!existsSync(configGypiPath)) {
    errors.push(`config.gypi not found: ${configGypiPath}`);
  }
  if (!existsSync(commonGypiPath)) {
    errors.push(`common.gypi not found: ${commonGypiPath}`);
  }

  const config = readHeaderConfig(headersDir);
  if (!config) {
    errors.push(`Failed to parse config.gypi at ${configGypiPath}`);
  } else {
    const thinLto = config.variables?.enable_thin_lto;
    if (thinLto !== "false") {
      errors.push(`enable_thin_lto is "${thinLto}" in headers config.gypi, expected "false"`);
    }
  }

  const dirName = headersDir.split(/[\\/]/).pop();
  if (dirName !== targetVersion) {
    errors.push(`Headers directory name "${dirName}" does not match target version "${targetVersion}"`);
  }

  return { valid: errors.length === 0, errors, config };
}
